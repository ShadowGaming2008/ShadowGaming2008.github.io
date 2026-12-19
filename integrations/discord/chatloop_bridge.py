"""A discord.py cog that links one Discord channel to one ChatLoop channel."""

import asyncio
from collections import deque
from datetime import datetime, timedelta, timezone
from io import BytesIO
import logging
import os
import time

import discord
from discord.ext import commands
import firebase_admin
from firebase_admin import firestore as firebase_firestore
from google.api_core.exceptions import AlreadyExists
from google.cloud import firestore

import firebase_store
from chatloop_bridge_text import (
    after_cursor, chatloop_messages, CHAT_MENTION, discord_message_content,
    discord_posts, discord_reply_data, https_url, webhook_profile,
)
from chatloop_bridge_media import (
    IMAGES_PER_HOUR, MAX_SOURCE_BYTES, decode_chatloop_image, discord_gif_link,
    is_media_attachment, prepare_discord_image,
)

log = logging.getLogger(__name__)
BRIDGE_SENDER_ID = "__chatloop_discord_bridge__"
CHATLOOP_APP_NAME = "chatloop-bridge"


def chatloop_firestore(project):
    """Reuse the bot's database when possible, otherwise open a named app."""
    if not project:
        raise ValueError("CHATLOOP_FIREBASE_PROJECT_ID must not be empty.")
    bot_db = firebase_store._get_db()
    if bot_db is not None and bot_db.project == project:
        return bot_db, None

    try:
        app = firebase_admin.get_app(CHATLOOP_APP_NAME)
    except ValueError:
        app = firebase_admin.initialize_app(options={"projectId": project}, name=CHATLOOP_APP_NAME)
    if app.project_id != project:
        raise RuntimeError("The named ChatLoop Firebase app uses a different project.")
    db = firebase_firestore.client(app=app)
    if db.project != project:
        raise RuntimeError("The ChatLoop Firestore client uses a different project.")
    return db, app


def required_setting(name):
    value = os.environ.get(name, "").strip()
    if not value or "/" in value:
        raise ValueError("Set " + name + " before loading the ChatLoop bridge.")
    return value


class ChatLoopBridge(commands.Cog):
    def __init__(self, bot):
        self.bot = bot
        self.server_id = required_setting("CHATLOOP_SERVER_ID")
        self.channel_id = required_setting("CHATLOOP_CHANNEL_ID")
        self.discord_id = int(required_setting("DISCORD_CHANNEL_ID"))
        self.bridge_uid = BRIDGE_SENDER_ID
        self.database_url = os.environ.get("CHATLOOP_DATABASE_URL", "").strip()
        self.avatar_base = os.environ.get("CHATLOOP_AVATAR_BASE_URL", "").strip()
        self._webhook = None
        self._member_names = {}
        self._names_until = 0
        self._task = None
        self._watch = None
        self._generation = 0
        self._wake = asyncio.Event()
        self._queue = None
        self._out_cursor = None
        self._in_id = None
        self._marker_warning = False
        self._media_times = deque()
        self._chatloop_app = None

    async def cog_load(self):
        self._task = asyncio.create_task(self._run(), name="chatloop-bridge")

    async def cog_unload(self):
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    @commands.Cog.listener()
    async def on_message(self, message):
        if message.guild and message.channel.id == self.discord_id:
            if not message.author.bot and not message.webhook_id:
                self._wake.set()

    @commands.Cog.listener()
    async def on_ready(self):
        self._wake.set()

    @commands.Cog.listener()
    async def on_resumed(self):
        self._wake.set()

    async def _run(self):
        await self.bot.wait_until_ready()
        while True:
            tasks = []
            try:
                project = os.environ.get("CHATLOOP_FIREBASE_PROJECT_ID", "dutch-card-game-60d1c").strip()
                self._db, self._chatloop_app = await asyncio.to_thread(chatloop_firestore, project)
                self._messages = (self._db.collection("servers").document(self.server_id)
                                  .collection("channels").document(self.channel_id).collection("messages"))
                key = "_".join((self.server_id, self.channel_id, str(self.discord_id)))
                self._state = self._db.collection("chatloopBridgeState").document(key)
                await self._load_state()
                self._queue = asyncio.Queue()
                await self._replace_watch()
                tasks = [
                    asyncio.create_task(self._send_chatloop()),
                    asyncio.create_task(self._sync_discord()),
                    asyncio.create_task(self._refresh_watch()),
                ]
                log.info("ChatLoop bridge started for Discord channel %s.", self.discord_id)
                await asyncio.gather(*tasks)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("ChatLoop bridge stopped; retrying in 15 seconds.")
            finally:
                for task in tasks:
                    task.cancel()
                if tasks:
                    await asyncio.gather(*tasks, return_exceptions=True)
                await self._stop_watch()
            await asyncio.sleep(15)

    async def _load_state(self):
        snapshot = await asyncio.to_thread(self._state.get)
        if snapshot.exists:
            state = snapshot.to_dict()
        else:
            now = datetime.now(timezone.utc)
            state = {
                "outTs": now,
                "outId": "",
                "inId": str(discord.utils.time_snowflake(now, high=True)),
            }
            await asyncio.to_thread(self._state.set, state)
            log.info("ChatLoop bridge initialized. Existing messages were left in place.")
        self._out_cursor = (state["outTs"], state.get("outId", ""))
        self._in_id = int(state["inId"])

    async def _stop_watch(self):
        self._generation += 1
        watch, self._watch = self._watch, None
        if watch:
            try:
                await asyncio.to_thread(watch.unsubscribe)
            except Exception:
                log.exception("Could not close the ChatLoop message watch.")

    async def _replace_watch(self):
        await self._stop_watch()
        timestamp, document_id = self._out_cursor
        # Firestore's live watch does not support field selection.
        query = self._messages.order_by("ts").order_by("__name__")
        if document_id:
            query = query.start_after({"ts": timestamp, "__name__": self._messages.document(document_id)})
        else:
            query = query.where("ts", ">=", timestamp)
        loop = asyncio.get_running_loop()
        generation = self._generation

        def enqueue(changes):
            if generation != self._generation:
                return
            for change in changes:
                if change.type.name == "ADDED":
                    self._queue.put_nowait(change.document)

        def callback(_snapshots, changes, _read_time):
            try:
                loop.call_soon_threadsafe(enqueue, changes)
            except RuntimeError:
                pass  # The event loop has already closed.

        self._watch = await asyncio.to_thread(query.on_snapshot, callback)

    async def _refresh_watch(self):
        # Reopen periodically from the saved cursor, including after a broken stream.
        while True:
            await asyncio.sleep(300)
            await self._replace_watch()

    async def _channel(self):
        channel = self.bot.get_channel(self.discord_id)
        if channel is None:
            channel = await self.bot.fetch_channel(self.discord_id)
        if not getattr(channel, "guild", None) or not hasattr(channel, "history"):
            raise RuntimeError("DISCORD_CHANNEL_ID must identify a server text channel.")
        return channel

    async def _webhook_for(self, channel):
        if self._webhook is not None:
            return self._webhook
        hooks = await channel.webhooks()
        bot_id = self.bot.user.id
        hook = next((item for item in hooks
                     if item.name == "ChatLoop Bridge"
                     and getattr(getattr(item, "user", None), "id", None) == bot_id), None)
        if hook is None:
            hook = await channel.create_webhook(name="ChatLoop Bridge", reason="ChatLoop message bridge")
        if not hook.token:
            raise RuntimeError("The ChatLoop webhook cannot send messages.")
        self._webhook = hook
        return hook

    async def _names_for(self, data):
        if not CHAT_MENTION.search(str(data.get("text") or "")):
            return {}
        if time.monotonic() >= self._names_until:
            try:
                ref = self._db.collection("servers").document(self.server_id)
                snapshot = await asyncio.to_thread(ref.get)
                members = (snapshot.to_dict() or {}).get("members") or {}
                self._member_names = {uid: member["name"] for uid, member in members.items()
                                      if isinstance(member, dict) and isinstance(member.get("name"), str)}
                self._names_until = time.monotonic() + 300
            except Exception:
                log.warning("ChatLoop member names could not be loaded for display.")
                self._names_until = time.monotonic() + 60
        return self._member_names

    async def _send_webhook_message(self, hook, profile, content, media=None, show_preview=False):
        async def send(avatar_url):
            options = {"username": profile["username"], "avatar_url": avatar_url,
                       "allowed_mentions": discord.AllowedMentions.none(), "wait": True,
                       "suppress_embeds": not show_preview}
            if media:
                with BytesIO(media[1]) as buffer:
                    await hook.send(content or None, **options, file=discord.File(buffer, filename=media[0]))
            else:
                await hook.send(content or None, **options)

        avatars = list(dict.fromkeys((profile["avatar_url"], profile["fallback_avatar_url"], None)))
        for index, avatar_url in enumerate(avatars):
            try:
                await send(avatar_url)
                return
            except discord.HTTPException as error:
                if error.status != 400 or avatar_url is None or index == len(avatars) - 1:
                    raise
                # Try the matching initial if Discord cannot load the photo.

    async def _send_chatloop(self):
        while True:
            snapshot = await self._queue.get()
            try:
                data = snapshot.to_dict() or {}
                timestamp = data.get("ts")
                if not after_cursor(timestamp, snapshot.id, self._out_cursor):
                    continue
                media = decode_chatloop_image(data.get("imageData"))
                names = {} if data.get("senderId") == self.bridge_uid else await self._names_for(data)
                profile = webhook_profile(data, self.avatar_base)
                messages = ([] if data.get("senderId") == self.bridge_uid else
                            chatloop_messages(data, names, has_media=bool(media), author=profile["author"]))
                sent = 0
                delay = 1
                while True:
                    try:
                        if sent < len(messages):
                            channel = await self._channel()
                            hook = await self._webhook_for(channel)
                            while sent < len(messages):
                                await self._send_webhook_message(hook, profile, messages[sent],
                                    media if sent == 0 else None, show_preview=data.get("kind") == "gif")
                                sent += 1
                        await asyncio.to_thread(
                            self._state.set, {"outTs": timestamp, "outId": snapshot.id}, merge=True
                        )
                        self._out_cursor = (timestamp, snapshot.id)
                        break
                    except asyncio.CancelledError:
                        raise
                    except Exception as error:
                        if getattr(error, "status", None) in (401, 404):
                            self._webhook = None
                        log.exception("ChatLoop to Discord delivery failed; retrying.")
                        await asyncio.sleep(delay)
                        delay = min(delay * 2, 60)
            finally:
                self._queue.task_done()

    async def _sync_discord(self):
        while True:
            self._wake.clear()
            try:
                channel = await self._channel()
                latest = self._in_id
                # Reading history also catches messages received while the bot was offline.
                async for message in channel.history(after=discord.Object(id=self._in_id),
                                                     oldest_first=True, limit=None):
                    if message.id <= self._in_id:
                        continue
                    latest = message.id
                    if message.author.bot or message.webhook_id:
                        continue
                    reply = await self._reply_for(message, channel)
                    media, skipped = await self._media_for(message)
                    await asyncio.to_thread(self._write_chatloop, message, reply, media, skipped)
                    await asyncio.to_thread(self._state.set, {"inId": str(latest)}, merge=True)
                    self._in_id = latest
                if latest > self._in_id:
                    await asyncio.to_thread(self._state.set, {"inId": str(latest)}, merge=True)
                    self._in_id = latest
                try:
                    await asyncio.wait_for(self._wake.wait(), timeout=60)
                except asyncio.TimeoutError:
                    pass
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("Discord to ChatLoop delivery failed; retrying.")
                await asyncio.sleep(15)

    async def _reply_for(self, message, channel):
        reference = getattr(message, "reference", None)
        if not reference or not reference.message_id or reference.channel_id != self.discord_id:
            return None
        original = getattr(reference, "resolved", None)
        if not getattr(original, "author", None):
            try:
                original = await channel.fetch_message(reference.message_id)
            except Exception:
                log.debug("Discord reply preview could not be loaded.")
                return None
        return discord_reply_data(original, self.bridge_uid,
                                  getattr(self.bot.user, "id", None))

    async def _media_for(self, message):
        images, skipped = [], 0
        for attachment in getattr(message, "attachments", []):
            if not is_media_attachment(attachment.filename, attachment.content_type):
                continue
            now = time.monotonic()
            while self._media_times and self._media_times[0] <= now - 3600:
                self._media_times.popleft()
            if (len(images) >= 4 or len(self._media_times) >= IMAGES_PER_HOUR
                    or attachment.size > MAX_SOURCE_BYTES or attachment.is_spoiler()):
                skipped += 1
                continue
            try:
                raw = await attachment.read()
                image = await asyncio.to_thread(prepare_discord_image, raw)
            except Exception:
                image = None
            if image:
                images.append(image)
                self._media_times.append(time.monotonic())
            else:
                skipped += 1
        return images, skipped

    def _write_chatloop(self, message, reply=None, media=None, skipped=0):
        content = discord_message_content(message)
        gif_link = discord_gif_link(message)
        if gif_link and gif_link not in content:
            content = (content + "\n" if content else "") + gif_link
        media = media or []
        if skipped:
            content = (content + "\n" if content else "") + "[Image attachment unavailable]"
        posts = discord_posts(message.author.display_name, content)
        if media and not posts:
            posts = discord_posts(message.author.display_name, "[Image]")
        text_count = len(posts)
        if media:
            for _ in media[1:]:
                posts.extend(discord_posts(message.author.display_name, "[Image]"))
        if not posts:
            return
        batch = self._db.batch()
        for index, text in enumerate(posts):
            ref = self._messages.document("discord_" + str(message.id) + "_" + str(index))
            data = {
                "senderId": self.bridge_uid,
                "senderName": "Discord Bridge",
                "senderAvatarEmoji": None,
                "senderPhotoURL": https_url(str(getattr(getattr(message.author, "display_avatar", None), "url", ""))),
                "senderProfileColor": None,
                "senderAvatarDecoration": None,
                "senderNameStyle": None,
                "text": text,
                "ts": firestore.SERVER_TIMESTAMP,
                "expireAt": datetime.now(timezone.utc) + timedelta(days=30),
                "nonce": "discord_" + str(message.id) + "_" + str(index),
            }
            if reply and index == 0:
                data["replyTo"] = reply
            image_index = 0 if index == 0 else index - text_count + 1
            if media and (index == 0 or index >= text_count):
                data["imageData"] = media[image_index]
            batch.create(ref, data)
        try:
            batch.commit()
        except AlreadyExists:
            return  # The previous attempt committed before its checkpoint was saved.
        if self.database_url:
            options = {"url": self.database_url}
            if self._chatloop_app is not None:
                options["app"] = self._chatloop_app
            try:
                from firebase_admin import db as realtime_db
                path = "lastMsg/s/" + self.server_id + "/" + self.channel_id
                realtime_db.reference(path, **options).set({
                    "t": int(time.time() * 1000), "by": self.bridge_uid
                })
            except Exception:
                if not self._marker_warning:
                    log.warning("ChatLoop unread markers could not be updated.")
                    self._marker_warning = True


async def setup(bot):
    await bot.add_cog(ChatLoopBridge(bot))
