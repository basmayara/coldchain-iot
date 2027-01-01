from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from DHT.notifications import call_telegram, is_configured


class Command(BaseCommand):
    help = "Show the chat id to put in .env, or send a test message when Telegram is ready."

    def handle(self, *args, **options):
        if not settings.TELEGRAM_BOT_TOKEN:
            raise CommandError("Put TELEGRAM_BOT_TOKEN in .env first (get it from @BotFather in Telegram).")
        if is_configured():
            _, error = call_telegram("sendMessage", {
                "chat_id": settings.TELEGRAM_CHAT_ID, "text": "✅ Cold chain alerts are connected.",
            })
            if error:
                raise CommandError(error)
            self.stdout.write(self.style.SUCCESS("Test message sent. Check Telegram."))
            return
        updates, error = call_telegram("getUpdates")
        if error:
            raise CommandError(error)
        chats = {}
        for update in updates or []:
            chat = (update.get("message") or update.get("my_chat_member") or {}).get("chat")
            if chat:
                chats[chat["id"]] = chat.get("title") or chat.get("first_name") or chat.get("username") or "chat"
        if not chats:
            raise CommandError("No message found. Send any message to your bot in Telegram, then run this again.")
        self.stdout.write("Copy one of these lines into .env, then run this command again to test:")
        for chat_id, name in chats.items():
            self.stdout.write(f"TELEGRAM_CHAT_ID={chat_id}    ({name})")
