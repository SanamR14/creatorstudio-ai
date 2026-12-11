import os
from dotenv import load_dotenv

load_dotenv()

APP_NAME = os.getenv(
    "APP_NAME", "CreatorStudio AI Engine"
)

APP_VERSION = os.getenv("APP_VERSION", "1.0.0")

OLLAMA_URL = os.getenv(
    "OLLAMA_URL", "http://127.0.0.1:11434"
)

TEXT_MODEL = os.getenv(
    "TEXT_MODEL", "qwen2.5:3b"
)

AI_TIMEOUT = int(os.getenv("AI_TIMEOUT", "600"))