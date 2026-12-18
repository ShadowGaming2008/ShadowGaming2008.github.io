from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class InstallerTests(unittest.TestCase):
    def test_install_and_repeat_preserves_original(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp).resolve()
            self.assertTrue(directory.is_relative_to(Path(tempfile.gettempdir()).resolve()))
            original = b"async def on_ready():\r\n        _config_task = asyncio.create_task(config_sync_loop())\r\n"
            (directory / "bot.py").write_bytes(original)
            (directory / "firebase_store.py").write_text("", encoding="utf-8")
            command = [sys.executable, "-B", str(ROOT / "install_bridge.py"), str(directory)]
            subprocess.run(command + ["--check"], check=True, capture_output=True)
            self.assertEqual((directory / "bot.py").read_bytes(), original)
            subprocess.run(command, check=True, capture_output=True)
            installed = (directory / "bot.py").read_bytes()
            self.assertIn(b"await bot.add_cog(chatloop_bridge.ChatLoopBridge(bot))", installed)
            self.assertIn(b"\r\n", installed)
            self.assertEqual((directory / "bot.py.chatloop-backup").read_bytes(), original)
            subprocess.run(command, check=True, capture_output=True)
            self.assertEqual((directory / "bot.py").read_bytes(), installed)

    def test_refuses_to_overwrite_a_different_cog(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp).resolve()
            self.assertTrue(directory.is_relative_to(Path(tempfile.gettempdir()).resolve()))
            (directory / "bot.py").write_text("        _config_task = asyncio.create_task(config_sync_loop())\n")
            (directory / "firebase_store.py").write_text("")
            (directory / "chatloop_bridge.py").write_text("existing code")
            result = subprocess.run([sys.executable, "-B", str(ROOT / "install_bridge.py"), str(directory)],
                                    capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual((directory / "chatloop_bridge.py").read_text(), "existing code")


if __name__ == "__main__":
    unittest.main()
