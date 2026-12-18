"""A discord.py cog that links one Discord channel to one ChatLoop channel."""

import asyncio
from datetime import datetime, timedelta, timezone
import logging
import os
import time

import discord
from discord.ext import commands
from google.api_core.exceptions import AlreadyExists
from google.cloud import firestore

import firebase_store
from chatloop_bridge_text import after_cursor, chatloop_posts, discord_posts

log = logging.getLogger(__name__)
BRIDGE_SENDER_ID = "__chatloop_discord_bridge__"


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
        self._task = None
        self._watch = None
        self._generation = 0
        self._wake = asyncio.Event()
        self._queue = None
        self._out_cursor = None
        self._in_id = None
        self._marker_warning = False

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
                self._db = await asyncio.to_thread(firebase_store._get_db)
                if self._db is None:
                    raise RuntimeError("The bot's Firestore connection is unavailable.")
                project = os.environ.get("CHATLOOP_FIREBASE_PROJECT_ID", "dutch-card-game-60d1c").strip()
                if self._db.project != project:
                    raise RuntimeError("The bot's Firestore project does not match ChatLoop.")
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
        # The bridge only needs text. Avoid downloading image payloads.
        query = (self._messages.select(["ts", "senderId", "senderName", "text", "kind"])
                 .order_by("ts").order_by("__name__"))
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

    async def _send_chatloop(self):
        while True:
            snapshot = await self._queue.get()
            try:
                data = snapshot.to_dict() or {}
                timestamp = data.get("ts")
                if not after_cursor(timestamp, snapshot.id, self._out_cursor):
                    continue
                posts = [] if data.get("senderId") == self.bridge_uid else chatloop_posts(data)
                sent = 0
                delay = 1
                while True:
                    try:
                        if sent < len(posts):
                            channel = await self._channel()
                            while sent < len(posts):
                                await channel.send(posts[sent], allowed_mentions=discord.AllowedMentions.none())
                                sent += 1
                        await asyncio.to_thread(
                            self._state.set, {"outTs": timestamp, "outId": snapshot.id}, merge=True
                        )
                        self._out_cursor = (timestamp, snapshot.id)
                        break
                    except asyncio.CancelledError:
                        raise
                    except Exception:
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
                    await asyncio.to_thread(self._write_chatloop, message)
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

    def _write_chatloop(self, message):
        posts = discord_posts(message.author.display_name, message.clean_content)
        if not posts:
            return
        batch = self._db.batch()
        for index, text in enumerate(posts):
            ref = self._messages.document("discord_" + str(message.id) + "_" + str(index))
            batch.create(ref, {
                "senderId": self.bridge_uid,
                "senderName": "Discord Bridge",
                "senderAvatarEmoji": None,
                "senderPhotoURL": None,
                "senderProfileColor": None,
                "senderAvatarDecoration": None,
                "senderNameStyle": None,
                "text": text,
                "ts": firestore.SERVER_TIMESTAMP,
                "expireAt": datetime.now(timezone.utc) + timedelta(days=30),
                "nonce": "discord_" + str(message.id) + "_" + str(index),
            })
        try:
            batch.commit()
        except AlreadyExists:
            return  # The previous attempt committed before its checkpoint was saved.
        if self.database_url:
            try:
                from firebase_admin import db as realtime_db
                path = "lastMsg/s/" + self.server_id + "/" + self.channel_id
                realtime_db.reference(path, url=self.database_url).set({
                    "t": int(time.time() * 1000), "by": self.bridge_uid
                })
            except Exception:
                if not self._marker_warning:
                    log.warning("ChatLoop unread markers could not be updated.")
                    self._marker_warning = True


async def setup(bot):
    await bot.add_cog(ChatLoopBridge(bot))
