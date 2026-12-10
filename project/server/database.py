from __future__ import annotations

import os
import sqlite3
from collections.abc import Generator
from pathlib import Path

from dotenv import load_dotenv
from fastapi import HTTPException, status
from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

DATABASE_PATH = Path(__file__).resolve().with_name("mockmeup.db")


class Base(DeclarativeBase):
    pass


_engine: Engine | None = None


def get_database_url() -> str:
    url = os.getenv("DATABASE_URL", "").strip()
    if not url:
        return f"sqlite:///{DATABASE_PATH.as_posix()}"
    if not url.startswith("sqlite:"):
        raise RuntimeError("DATABASE_URL must use SQLite (sqlite:///...).")
    return url


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        url = get_database_url()
        _engine = create_engine(
            url,
            connect_args={"check_same_thread": False},
            pool_pre_ping=True,
        )
        event.listen(_engine, "connect", _enable_sqlite_foreign_keys)
    return _engine


def _enable_sqlite_foreign_keys(
    dbapi_connection: sqlite3.Connection, _connection_record: object
) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


def get_db() -> Generator[Session, None, None]:
    try:
        engine = get_engine()
    except RuntimeError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SQLite database is not configured correctly.",
        ) from error

    with Session(engine) as session:
        yield session
