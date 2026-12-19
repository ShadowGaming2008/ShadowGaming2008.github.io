import asyncio
from datetime import datetime, timedelta, timezone
import importlib.util
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import AsyncMock, Mock, patch
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from chatloop_bridge_text import (
    after_cursor, chatloop_messages, discord_message_content, discord_reply_data,
    https_url, webhook_profile,
)
from build_webhook_update import update_bridge


def load_cog_with_stubs():
    discord = types.ModuleType("discord")
    discord.ext = types.ModuleType("discord.ext")
    discord.ext.commands = types.ModuleType("discord.ext.commands")
    discord.ext.commands.Cog = type("Cog", (), {"listener": classmethod(lambda cls: lambda fn: fn)})
    discord.AllowedMentions = type("AllowedMentions", (), {"none": staticmethod(lambda: "no-pings")})
    discord.HTTPException = type("HTTPException", (Exception,), {})
    discord.Embed = Mock(side_effect=lambda **kwargs: types.SimpleNamespace(**kwargs, set_image=Mock(), set_author=Mock()))
    discord.File = Mock()
    google = types.ModuleType("google")
    google.api_core = types.ModuleType("google.api_core")
    google.api_core.exceptions = types.ModuleType("google.api_core.exceptions")
    google.api_core.exceptions.AlreadyExists = type("AlreadyExists", (Exception,), {})
    google.cloud = types.ModuleType("google.cloud")
    google.cloud.firestore = types.SimpleNamespace(SERVER_TIMESTAMP=object())
    firebase_admin = types.ModuleType("firebase_admin")
    firebase_admin.firestore = types.ModuleType("firebase_admin.firestore")
    firebase_admin.credentials = types.ModuleType("firebase_admin.credentials")
    modules = {
        "discord": discord, "discord.ext": discord.ext, "discord.ext.commands": discord.ext.commands,
        "google": google, "google.api_core": google.api_core,
        "google.api_core.exceptions": google.api_core.exceptions,
        "google.cloud": google.cloud, "firebase_store": types.ModuleType("firebase_store"),
        "firebase_admin": firebase_admin, "firebase_admin.firestore": firebase_admin.firestore,
        "firebase_admin.credentials": firebase_admin.credentials,
    }
    spec = importlib.util.spec_from_file_location("tested_chatloop_bridge", ROOT / "chatloop_bridge.py")
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, modules):
        spec.loader.exec_module(module)
    return module


COG = load_cog_with_stubs()


class FormattingTests(unittest.TestCase):
    def test_webhook_profile_uses_selected_avatar_and_colour(self):
        profile = webhook_profile({"senderName": "Shadow", "senderAvatarEmoji": "g:cat",
                                   "senderPhotoURL": "https://example.com/photo.png",
                                   "senderProfileColor": {"type": "gradient", "c1": "#34aBcD",
                                                          "c2": "#112233", "angle": 45}},
                                  "https://avatar.example")
        self.assertEqual(profile["username"], "Shadow · ChatLoop")
        url = urlsplit(profile["avatar_url"])
        self.assertEqual(url.path, "/v1/avatar.png")
        self.assertEqual(parse_qs(url.query), {"glyph": ["cat"], "c1": ["34abcd"],
                                              "c2": ["112233"], "angle": ["45"]})

    def test_photo_and_default_fallbacks(self):
        profile = webhook_profile({"senderName": "Sam", "senderPhotoURL": "https://example.com/p.png",
                                   "senderProfileColor": {"c1": "#ff0033"}}, "https://avatar.example")
        self.assertEqual(profile["avatar_url"], "https://example.com/p.png")
        self.assertEqual(parse_qs(urlsplit(profile["fallback_avatar_url"]).query),
                         {"c1": ["ff0033"], "letter": ["S"]})
        profile = webhook_profile({"senderName": "Sam", "senderAvatarEmoji": "🦊"}, "https://avatar.example")
        self.assertEqual(parse_qs(urlsplit(profile["avatar_url"]).query)["glyph"], ["fox"])
        self.assertIsNone(webhook_profile({"senderName": "Sam"})["avatar_url"])
        self.assertIsNone(https_url("data:image/png;base64,abc"))

    def test_reserved_webhook_names_keep_the_original_in_the_message(self):
        profile = webhook_profile({"senderName": "DiscordFan"})
        self.assertEqual(profile["username"], "ChatLoop member · ChatLoop")
        self.assertEqual(profile["author"], "DiscordFan")
        self.assertEqual(chatloop_messages({"text": "hello"}, author=profile["author"]), ["**DiscordFan**\nhello"])

    def test_mentions_are_readable_without_cross_platform_pings(self):
        messages = chatloop_messages({"text": "Hello <@chatloopUser123> @everyone"}, {"chatloopUser123": "Sam"})
        self.assertEqual(messages, ["Hello @Sam @everyone"])
        message = types.SimpleNamespace(content="<@123> <@&77> <#88> @everyone",
            mentions=[types.SimpleNamespace(id=123, display_name="Sam")],
            role_mentions=[types.SimpleNamespace(id=77, name="Players")],
            channel_mentions=[types.SimpleNamespace(id=88, name="games")])
        self.assertEqual(discord_message_content(message), "@Sam @Players #games @\u200beveryone")

    def test_media_and_reply_previews(self):
        self.assertEqual(chatloop_messages({"text": "[Image]"}, has_media=True), [""])
        self.assertEqual(chatloop_messages({"kind": "gif", "gifUrl": "https://example.com/a.gif"}),
                         ["https://example.com/a.gif"])
        messages = chatloop_messages({"text": "answer", "replyTo": {"senderName": "Sam", "text": "hello"}})
        self.assertEqual(messages, ["> Sam: hello\nanswer"])
        webhook = types.SimpleNamespace(webhook_id=1, author=types.SimpleNamespace(display_name="Sam · ChatLoop"),
                                        content="hello", embeds=[])
        self.assertEqual(discord_reply_data(webhook, "bridge", 9)["senderName"], "Sam")

    def test_long_messages_fit_discord_limit_with_reply(self):
        messages = chatloop_messages({"text": "😀" * 2000, "replyTo": {"senderName": "Sam", "text": "hello"}},
                                     author="DiscordFan")
        self.assertTrue(all(len(m.encode("utf-16-le")) // 2 <= 2000 for m in messages))

    def test_cursor_order(self):
        now = datetime.now(timezone.utc)
        self.assertTrue(after_cursor(now, "b", (now, "a")))
        self.assertFalse(after_cursor(now, "a", (now, "b")))
        self.assertFalse(after_cursor(None, "a", (now, "")))


class CogTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        env = patch.dict("os.environ", {"CHATLOOP_SERVER_ID": "server", "CHATLOOP_CHANNEL_ID": "channel",
                                       "DISCORD_CHANNEL_ID": "123"})
        env.start()
        self.addCleanup(env.stop)
        self.bot = Mock()
        self.bot.user.id = 9
        self.cog = COG.ChatLoopBridge(self.bot)

    async def test_reuses_own_webhook(self):
        hook = types.SimpleNamespace(name="ChatLoop Bridge", user=types.SimpleNamespace(id=9), token="present")
        channel = types.SimpleNamespace(webhooks=AsyncMock(return_value=[hook]), create_webhook=AsyncMock())
        self.assertIs(await self.cog._webhook_for(channel), hook)
        self.assertIs(await self.cog._webhook_for(channel), hook)
        channel.webhooks.assert_awaited_once()
        channel.create_webhook.assert_not_awaited()

    async def test_creates_webhook_when_missing(self):
        hook = types.SimpleNamespace(token="present")
        channel = types.SimpleNamespace(webhooks=AsyncMock(return_value=[]),
                                        create_webhook=AsyncMock(return_value=hook))
        self.assertIs(await self.cog._webhook_for(channel), hook)
        channel.create_webhook.assert_awaited_once()

    async def test_photo_failure_tries_matching_initial(self):
        error = COG.discord.HTTPException()
        error.status = 400
        hook = types.SimpleNamespace(send=AsyncMock(side_effect=[error, None]))
        profile = {"username": "Sam · ChatLoop", "avatar_url": "https://photo.example/p.png",
                   "fallback_avatar_url": "https://avatar.example/v1/avatar.png?letter=S"}
        await self.cog._send_webhook_message(hook, profile, "hello")
        self.assertEqual([call.kwargs["avatar_url"] for call in hook.send.call_args_list],
                         [profile["avatar_url"], profile["fallback_avatar_url"]])

    async def test_outgoing_uses_webhook_and_no_pings(self):
        now = datetime.now(timezone.utc)
        self.cog._out_cursor = (now - timedelta(seconds=1), "")
        self.cog._queue = asyncio.Queue()
        self.cog._state = Mock()
        self.cog.avatar_base = "https://avatar.example"
        hook = types.SimpleNamespace(send=AsyncMock())
        channel = types.SimpleNamespace(guild=object(), history=Mock(),
            webhooks=AsyncMock(return_value=[types.SimpleNamespace(
                name="ChatLoop Bridge", user=self.bot.user, token="present", send=hook.send)]))
        self.bot.get_channel.return_value = channel
        self.cog._names_for = AsyncMock(return_value={"chatloopUser123": "Sam"})
        snapshot = types.SimpleNamespace(id="a", to_dict=lambda: {
            "ts": now, "senderId": "player", "senderName": "Shadow",
            "senderProfileColor": {"c1": "#123456"}, "text": "Hi <@chatloopUser123>"})
        await self.cog._queue.put(snapshot)
        task = asyncio.create_task(self.cog._send_chatloop())
        await asyncio.wait_for(self.cog._queue.join(), 2)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        options = hook.send.call_args.kwargs
        self.assertEqual(options["username"], "Shadow · ChatLoop")
        self.assertEqual(hook.send.call_args.args[0], "Hi @Sam")
        self.assertNotIn("embed", options)
        self.assertTrue(options["suppress_embeds"])
        self.assertIn("c1=123456", options["avatar_url"])
        self.assertEqual(options["allowed_mentions"], "no-pings")
        self.assertEqual(self.cog._out_cursor, (now, "a"))

    def test_imported_message_keeps_avatar_and_plain_mentions(self):
        self.cog._db, self.cog._messages = Mock(), Mock()
        message = types.SimpleNamespace(id=42, author=types.SimpleNamespace(display_name="Sam",
            display_avatar=types.SimpleNamespace(url="https://example.com/sam.png")),
            content="Hi <@123>", mentions=[types.SimpleNamespace(id=123, display_name="Alex")])
        self.cog._write_chatloop(message)
        data = self.cog._db.batch.return_value.create.call_args.args[1]
        self.assertEqual(data["senderId"], COG.BRIDGE_SENDER_ID)
        self.assertEqual(data["senderPhotoURL"], "https://example.com/sam.png")
        self.assertEqual(data["text"], "Discord · Sam: Hi @Alex")


class UpdateTests(unittest.TestCase):
    def test_template_can_be_updated_without_changing_connection_code(self):
        source = (ROOT / "chatloop_bridge.py").read_text(encoding="utf-8")
        result = update_bridge(source, source)
        compile(result, "chatloop_bridge.py", "exec")
        self.assertIn("async def _webhook_for", result)
        self.assertIn("from chatloop_bridge_text import", result)
        self.assertNotIn("self.mention_links", result)
        self.assertIn(source[source.index("def chatloop_firestore"):source.index("def required_setting")], result)


if __name__ == "__main__":
    unittest.main()
