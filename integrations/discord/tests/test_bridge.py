import asyncio
from datetime import datetime, timedelta, timezone
import importlib.util
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import AsyncMock, Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from chatloop_bridge_text import (
    after_cursor, chatloop_cards, chatloop_posts, discord_message_content, discord_ping_ids,
    discord_posts, discord_reply_data, mention_links, split_text,
)


class FormattingTests(unittest.TestCase):
    def test_split_preserves_unicode(self):
        self.assertEqual(split_text("ab😀cd", 3), ["ab", "😀c", "d"])
        self.assertEqual("".join(split_text("😀" * 2500, 1900)), "😀" * 2500)

    def test_chat_formatting(self):
        self.assertEqual(chatloop_posts({"senderName": "**Sam**", "text": "<@abcdef> hello"}),
                         ["**Sam** · `ChatLoop`\n@member hello"])
        self.assertEqual(chatloop_posts({"kind": "gif", "text": "url"}), [])
        self.assertEqual(chatloop_posts({"text": "[Image]", "imageData": "data"}),
                         ["**User** · `ChatLoop`\n[Image attachment]"])

    def test_discord_formatting(self):
        posts = discord_posts("Sam", "x" * 2000)
        self.assertEqual(len(posts), 2)
        self.assertTrue(all(len(p) <= 2000 for p in posts))
        self.assertEqual(discord_posts("Sam", "  "), [])

    def test_linked_mentions_round_trip(self):
        links = mention_links('{"chatloopUser123":"123456789012345678"}')
        message = types.SimpleNamespace(
            content="<@!123456789012345678> <@999> <@&77> <#88> <:wave:123> @everyone",
            mentions=[types.SimpleNamespace(id=999, display_name="Other")],
            role_mentions=[types.SimpleNamespace(id=77, name="Players")],
            channel_mentions=[types.SimpleNamespace(id=88, name="games")],
        )
        content, mentioned = discord_message_content(message, links)
        self.assertEqual(content, "<@chatloopUser123> @Other @Players #games :wave: @\u200beveryone")
        self.assertEqual(mentioned, {"chatloopUser123"})
        posts = chatloop_posts({"senderName": "Sam", "text": "<@chatloopUser123> <@unknownUser>"}, links)
        self.assertIn("<@123456789012345678> @member", posts[0])
        self.assertEqual(discord_ping_ids(posts[0], links), ["123456789012345678"])

    def test_invalid_mention_pairs_are_rejected(self):
        for value in ('[]', '{"short":"123"}', '{"firstUser":"123456789012345678","otherUser":"123456789012345678"}'):
            with self.assertRaises(ValueError):
                mention_links(value)
        self.assertEqual(mention_links(""), {})

    def test_reply_previews_in_both_directions(self):
        original = types.SimpleNamespace(id=42, author=types.SimpleNamespace(id=3, bot=False, display_name="Sam"),
                                         content="hello")
        reply = discord_reply_data(original, {}, "bridge", 9)
        self.assertEqual(reply["msgId"], "discord_42_0")
        self.assertEqual(reply["text"], "Discord · Sam: hello")
        posts = chatloop_posts({"senderName": "Player", "text": "answer", "replyTo": reply})
        self.assertIn("> Sam: hello\nanswer", posts[0])
        original.author = types.SimpleNamespace(id=9, bot=True)
        original.content = "**Player** · `ChatLoop`\nhello"
        self.assertEqual(discord_reply_data(original, {}, "bridge", 9)["senderName"], "Player")
        original.embeds = [types.SimpleNamespace(footer=types.SimpleNamespace(text="ChatLoop"),
                          author=types.SimpleNamespace(name="Player"), description="hello")]
        self.assertEqual(discord_reply_data(original, {}, "bridge", 9)["text"], "hello")

    def test_long_reply_stays_within_discord_limit(self):
        posts = chatloop_posts({"senderName": "😀" * 32, "text": "😀" * 2500,
                                "replyTo": {"senderName": "😀" * 32, "text": "😀" * 90}})
        self.assertTrue(all(len(post.encode("utf-16-le")) // 2 <= 2000 for post in posts))

    def test_embed_cards_include_author_media_and_linked_pings(self):
        cards = chatloop_cards({"senderName": "Sam", "text": "hello <@chatloopUser123>"},
                               {"chatloopUser123": "123456789012345678"})
        self.assertEqual(cards[0]["author"], "Sam")
        self.assertEqual(cards[0]["description"], "hello <@123456789012345678>")
        self.assertEqual(cards[0]["mentions"], ["123456789012345678"])
        gif = chatloop_cards({"kind": "gif", "gifUrl": "https://example.com/clip.gif"})
        self.assertEqual(gif[0]["image_url"], "https://example.com/clip.gif")
        self.assertEqual(chatloop_cards({"text": "[Image]"}, has_media=True)[0]["description"], "")

    def test_cursor_order(self):
        now = datetime.now(timezone.utc)
        self.assertTrue(after_cursor(now, "b", (now, "a")))
        self.assertFalse(after_cursor(now, "a", (now, "b")))
        self.assertTrue(after_cursor(now + timedelta(seconds=1), "a", (now, "z")))
        self.assertFalse(after_cursor(None, "a", (now, "")))


def load_cog_with_stubs():
    discord = types.ModuleType("discord")
    discord.ext = types.ModuleType("discord.ext")
    discord.ext.commands = types.ModuleType("discord.ext.commands")
    discord.ext.commands.Cog = type("Cog", (), {"listener": classmethod(lambda cls: lambda fn: fn)})
    discord.AllowedMentions = type("AllowedMentions", (), {"none": staticmethod(lambda: None)})
    discord.Embed = lambda **kwargs: Mock(**kwargs)
    discord.Object = lambda id: types.SimpleNamespace(id=id)
    google = types.ModuleType("google")
    google.api_core = types.ModuleType("google.api_core")
    google.api_core.exceptions = types.ModuleType("google.api_core.exceptions")
    google.api_core.exceptions.AlreadyExists = type("AlreadyExists", (Exception,), {})
    google.cloud = types.ModuleType("google.cloud")
    google.cloud.firestore = types.SimpleNamespace(SERVER_TIMESTAMP=object())
    firebase_admin = types.ModuleType("firebase_admin")
    firebase_admin.firestore = types.ModuleType("firebase_admin.firestore")
    firebase_admin.credentials = types.ModuleType("firebase_admin.credentials")
    firebase_store = types.ModuleType("firebase_store")
    modules = {
        "discord": discord, "discord.ext": discord.ext, "discord.ext.commands": discord.ext.commands,
        "google": google, "google.api_core": google.api_core,
        "google.api_core.exceptions": google.api_core.exceptions,
        "google.cloud": google.cloud, "firebase_store": firebase_store,
        "firebase_admin": firebase_admin, "firebase_admin.firestore": firebase_admin.firestore,
        "firebase_admin.credentials": firebase_admin.credentials,
    }
    spec = importlib.util.spec_from_file_location("tested_chatloop_bridge", ROOT / "chatloop_bridge.py")
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, modules):
        spec.loader.exec_module(module)
    return module


COG = load_cog_with_stubs()


class FirestoreSelectionTests(unittest.TestCase):
    def test_reuses_bot_database_when_project_matches(self):
        db = types.SimpleNamespace(project="site")
        with patch.object(COG.firebase_store, "_get_db", return_value=db, create=True), \
             patch.object(COG.firebase_admin, "get_app", create=True) as get_app:
            self.assertEqual(COG.chatloop_firestore("site"), (db, None))
        get_app.assert_not_called()

    def test_uses_named_app_for_different_project(self):
        bot_db = types.SimpleNamespace(project="bot")
        site_db = types.SimpleNamespace(project="site")
        app = types.SimpleNamespace(project_id="site")
        with patch.object(COG.firebase_store, "_get_db", return_value=bot_db, create=True), \
             patch.object(COG.firebase_admin, "get_app", side_effect=ValueError, create=True), \
             patch.object(COG.firebase_admin, "initialize_app", return_value=app, create=True) as initialize, \
             patch.object(COG.firebase_firestore, "client", return_value=site_db, create=True) as client:
            self.assertEqual(COG.chatloop_firestore("site"), (site_db, app))
        initialize.assert_called_once_with(options={"projectId": "site"}, name=COG.CHATLOOP_APP_NAME)
        client.assert_called_once_with(app=app)

    def test_reuses_named_app_and_rejects_project_mismatch(self):
        bot_db = types.SimpleNamespace(project="bot")
        app = types.SimpleNamespace(project_id="other")
        with patch.object(COG.firebase_store, "_get_db", return_value=bot_db, create=True), \
             patch.object(COG.firebase_admin, "get_app", return_value=app, create=True):
            with self.assertRaisesRegex(RuntimeError, "different project"):
                COG.chatloop_firestore("site")


class CogTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        values = {"CHATLOOP_SERVER_ID": "server", "CHATLOOP_CHANNEL_ID": "channel",
                  "DISCORD_CHANNEL_ID": "123"}
        self.env = patch.dict("os.environ", values)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.bot = Mock()
        self.cog = COG.ChatLoopBridge(self.bot)

    def test_imported_message_uses_normal_chat_fields(self):
        self.cog._db = Mock()
        self.cog._messages = Mock()
        batch = self.cog._db.batch.return_value
        message = types.SimpleNamespace(id=42, author=types.SimpleNamespace(display_name="Sam"),
                                        clean_content="hello")
        self.cog._write_chatloop(message)
        batch.create.assert_called_once()
        ref, data = batch.create.call_args.args
        self.cog._messages.document.assert_called_once_with("discord_42_0")
        self.assertEqual(data["senderId"], COG.BRIDGE_SENDER_ID)
        self.assertEqual(data["text"], "Discord · Sam: hello")
        batch.commit.assert_called_once()

    def test_imported_images_use_separate_message_documents(self):
        self.cog._db = Mock()
        self.cog._messages = Mock()
        message = types.SimpleNamespace(id=42, author=types.SimpleNamespace(display_name="Sam"), content="caption")
        self.cog._write_chatloop(message, media=["first-image", "second-image"])
        rows = [call.args[1] for call in self.cog._db.batch.return_value.create.call_args_list]
        self.assertEqual([row["imageData"] for row in rows], ["first-image", "second-image"])
        self.assertEqual(rows[0]["text"], "Discord · Sam: caption")
        self.assertEqual(rows[1]["text"], "Discord · Sam: [Image]")

    def test_chatloop_image_caption_and_gif_link(self):
        self.assertEqual(chatloop_posts({"senderName": "Sam", "text": "[Image]"}, has_media=True),
                         ["**Sam** · `ChatLoop`\n"])
        self.assertIn("caption", chatloop_posts({"senderName": "Sam", "text": "caption"}, has_media=True)[0])
        self.assertIn("https://example.com/clip.gif",
                      chatloop_posts({"kind": "gif", "gifUrl": "https://example.com/clip.gif"})[0])

    def test_linked_discord_mention_creates_inbox_entry(self):
        self.cog.mention_links = {"chatloopUser123": "123456789012345678"}
        self.cog.database_url = "test-database"
        self.cog._db = Mock()
        self.cog._messages = Mock()
        message = types.SimpleNamespace(id=42, author=types.SimpleNamespace(display_name="Sam"),
                                        content="hello <@123456789012345678>")
        realtime = Mock()
        with patch.object(COG.firebase_admin, "db", realtime, create=True), \
             patch.dict(sys.modules, {"firebase_admin": COG.firebase_admin}):
            self.cog._write_chatloop(message)
        paths = [call.args[0] for call in realtime.reference.call_args_list]
        self.assertIn("inbox/chatloopUser123/discord_42", paths)
        data = self.cog._db.batch.return_value.create.call_args.args[1]
        self.assertIn("<@chatloopUser123>", data["text"])

    async def test_outgoing_skips_bridge_echo_and_saves_cursor(self):
        now = datetime.now(timezone.utc)
        self.cog._out_cursor = (now - timedelta(seconds=1), "")
        self.cog._queue = asyncio.Queue()
        self.cog._state = Mock()
        channel = types.SimpleNamespace(guild=object(), send=AsyncMock(), history=Mock())
        self.bot.get_channel.return_value = channel
        for document_id, sender in (("a", COG.BRIDGE_SENDER_ID), ("b", "player")):
            snapshot = types.SimpleNamespace(id=document_id,
                to_dict=lambda sender=sender: {"ts": now, "senderId": sender, "senderName": "Player", "text": "hello"})
            await self.cog._queue.put(snapshot)
        task = asyncio.create_task(self.cog._send_chatloop())
        await asyncio.wait_for(self.cog._queue.join(), 2)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        channel.send.assert_awaited_once()
        self.assertEqual(self.cog._out_cursor, (now, "b"))
        self.assertEqual(self.cog._state.set.call_count, 2)

    async def test_outgoing_linked_user_mention(self):
        now = datetime.now(timezone.utc)
        self.cog.mention_links = {"chatloopUser123": "123456789012345678"}
        self.cog._out_cursor = (now - timedelta(seconds=1), "")
        self.cog._queue = asyncio.Queue()
        self.cog._state = Mock()
        channel = types.SimpleNamespace(guild=object(), send=AsyncMock(), history=Mock())
        self.bot.get_channel.return_value = channel
        snapshot = types.SimpleNamespace(id="a", to_dict=lambda: {
            "ts": now, "senderId": "player", "senderName": "Player", "text": "hello <@chatloopUser123>"
        })
        await self.cog._queue.put(snapshot)
        allowed = Mock()
        with patch.object(COG.discord, "AllowedMentions", allowed):
            task = asyncio.create_task(self.cog._send_chatloop())
            await asyncio.wait_for(self.cog._queue.join(), 2)
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        self.assertIn("<@123456789012345678>", channel.send.call_args.args[0])
        self.assertEqual(allowed.call_args.kwargs["users"][0].id, 123456789012345678)
        channel.send.call_args.kwargs["embed"].set_author.assert_called_once_with(name="Player")
        channel.send.call_args.kwargs["embed"].set_footer.assert_called_once_with(text="ChatLoop")

    async def test_outgoing_image_is_sent_as_a_discord_file(self):
        now = datetime.now(timezone.utc)
        self.cog._out_cursor = (now - timedelta(seconds=1), "")
        self.cog._queue = asyncio.Queue()
        self.cog._state = Mock()
        channel = types.SimpleNamespace(guild=object(), send=AsyncMock(), history=Mock())
        self.bot.get_channel.return_value = channel
        snapshot = types.SimpleNamespace(id="a", to_dict=lambda: {
            "ts": now, "senderId": "player", "senderName": "Player",
            "text": "[Image]", "imageData": "data:image/png;base64,YWJj",
        })
        await self.cog._queue.put(snapshot)
        file_factory = Mock()
        with patch.object(COG.discord, "File", file_factory, create=True):
            task = asyncio.create_task(self.cog._send_chatloop())
            await asyncio.wait_for(self.cog._queue.join(), 2)
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        self.assertIn("file", channel.send.call_args.kwargs)
        self.assertEqual(file_factory.call_args.kwargs["filename"], "chatloop-image.png")

    async def test_discord_media_hourly_limit(self):
        attachments = [types.SimpleNamespace(filename="a.png", content_type="image/png", size=10,
                        is_spoiler=lambda: False, read=AsyncMock(return_value=b"image")) for _ in range(4)]
        with patch.object(COG, "prepare_discord_image", return_value="image-data"):
            first, _ = await self.cog._media_for(types.SimpleNamespace(attachments=attachments[:2]))
            images, skipped = await self.cog._media_for(types.SimpleNamespace(attachments=attachments[2:]))
        self.assertEqual(len(first) + len(images), 3)
        self.assertEqual(skipped, 1)
        attachments[-1].read.assert_not_awaited()

    async def test_discord_history_catches_up_in_order(self):
        messages = [
            types.SimpleNamespace(id=11, author=types.SimpleNamespace(bot=False), webhook_id=None),
            types.SimpleNamespace(id=12, author=types.SimpleNamespace(bot=True), webhook_id=None),
            types.SimpleNamespace(id=13, author=types.SimpleNamespace(bot=False), webhook_id=None),
        ]
        async def history(**_kwargs):
            for message in messages:
                yield message
        self.bot.get_channel.return_value = types.SimpleNamespace(guild=object(), history=history)
        self.cog._in_id = 10
        self.cog._state = Mock()
        self.cog._write_chatloop = Mock()
        task = asyncio.create_task(self.cog._sync_discord())
        async def wait_for_checkpoint():
            while self.cog._in_id < 13:
                await asyncio.sleep(0.01)
        await asyncio.wait_for(wait_for_checkpoint(), 2)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        self.assertEqual([call.args[0].id for call in self.cog._write_chatloop.call_args_list], [11, 13])


if __name__ == "__main__":
    unittest.main()
