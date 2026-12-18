"""Install the ChatLoop cog into the matching discord-bot repository."""

import argparse
from pathlib import Path
import shutil

HERE = Path(__file__).resolve().parent
MODULES = ("chatloop_bridge.py", "chatloop_bridge_text.py", "chatloop_bridge_media.py")
ANCHOR = b"        _config_task = asyncio.create_task(config_sync_loop())"
MARKER = b"            await bot.add_cog(chatloop_bridge.ChatLoopBridge(bot))"
BLOCK = (
    b"        try:",
    b"            import chatloop_bridge",
    MARKER,
    b'            print("ChatLoop bridge loaded.")',
    b"        except Exception as e:",
    b'            print(f"ChatLoop bridge failed to load: {e!r}")',
)


def normalized(data):
    return data.replace(b"\r\n", b"\n")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("bot_directory", type=Path, help="Directory containing bot.py")
    parser.add_argument("--check", action="store_true", help="Check compatibility without writing")
    args = parser.parse_args()
    directory = args.bot_directory.resolve()
    bot = directory / "bot.py"
    if not bot.is_file() or not (directory / "firebase_store.py").is_file():
        parser.error("The target must contain bot.py and firebase_store.py.")
    original = bot.read_bytes()
    lines = original.splitlines(keepends=True)
    installed = any(line.rstrip(b"\r\n") == MARKER for line in lines)
    matches = [i for i, line in enumerate(lines) if line.rstrip(b"\r\n") == ANCHOR]
    if not installed and len(matches) != 1:
        parser.error("The bot startup code does not match the supplied version.")
    for name in MODULES:
        target = directory / name
        if target.exists() and normalized(target.read_bytes()) != normalized((HERE / name).read_bytes()):
            parser.error(name + " already exists with different contents. Review it before installing.")
    backup = directory / "bot.py.chatloop-backup"
    if not installed and backup.exists():
        parser.error("A bot.py.chatloop-backup already exists. Review it before installing.")
    if args.check:
        print("Compatible bot directory. " + ("Startup hook already installed." if installed else "Startup hook can be added."))
        return
    if not installed:
        shutil.copy2(bot, backup)
    for name in MODULES:
        if not (directory / name).exists():
            shutil.copy2(HERE / name, directory / name)
    if not installed:
        index = matches[0]
        newline = b"\r\n" if lines[index].endswith(b"\r\n") else b"\n"
        lines.insert(index, newline.join(BLOCK) + newline)
        bot.write_bytes(b"".join(lines))
    print("ChatLoop bridge installed. Configure the service variables before restarting the bot.")


if __name__ == "__main__":
    main()
