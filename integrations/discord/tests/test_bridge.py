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

from chatloop_bridge_text import after_cursor, chatloop_posts, discord_posts, split_text


class FormattingTests(unittest.TestCase):
    def test_split_preserves_unicode(self):
        self.assertEqual(split_text("ab😀cd", 3), ["ab", "😀c", "d"])
        self.assertEqual("".join(split_text("😀" * 2500, 1900)), "😀" * 2500)

    def test_chat_formatting(self):
        self.assertEqual(chatloop_posts({"senderName": "**Sam**", "text": "<@abcdef> hello"}),
                         ["**Sam**: @member hello"])
        self.assertEqual(chatloop_posts({"kind": "gif", "text": "url"}), [])
        self.assertEqual(chatloop_posts({"text": "[Image]", "imageData": "data"}),
                         ["**User**: [Image attachment]"])

    def test_discord_formatting(self):
        posts = discord_posts("Sam", "x" * 2000)
        self.assertEqual(len(posts), 2)
        self.assertTrue(all(len(p) <= 2000 for p in posts))
        self.assertEqual(discord_posts("Sam", "  "), [])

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
    discord.Object = lambda id: types.SimpleNamespace(id=id)
    google = types.ModuleType("google")
    google.api_core = types.ModuleType("google.api_core")
    google.api_core.exceptions = types.ModuleType("google.api_core.exceptions")
    google.api_core.exceptions.AlreadyExists = type("AlreadyExists", (Exception,), {})
    google.cloud = types.ModuleType("google.cloud")
    google.cloud.firestore = types.SimpleNamespace(SERVER_TIMESTAMP=object())
    firebase_store = types.ModuleType("firebase_store")
    modules = {
        "discord": discord, "discord.ext": discord.ext, "discord.ext.commands": discord.ext.commands,
        "google": google, "google.api_core": google.api_core,
        "google.api_core.exceptions": google.api_core.exceptions,
        "google.cloud": google.cloud, "firebase_store": firebase_store,
    }
    spec = importlib.util.spec_from_file_location("tested_chatloop_bridge", ROOT / "chatloop_bridge.py")
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, modules):
        spec.loader.exec_module(module)
    return module


COG = load_cog_with_stubs()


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
