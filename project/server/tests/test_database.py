from __future__ import annotations

import os
import unittest
from pathlib import Path
from unittest.mock import patch

from database import DATABASE_PATH, get_database_url


class DatabaseConfigurationTests(unittest.TestCase):
    def test_defaults_to_a_local_sqlite_database(self) -> None:
        with patch.dict(os.environ, {"DATABASE_URL": ""}):
            self.assertEqual(
                get_database_url(),
                f"sqlite:///{DATABASE_PATH.as_posix()}",
            )

    def test_accepts_a_custom_sqlite_database_url(self) -> None:
        database_url = f"sqlite:///{Path('custom.db').as_posix()}"
        with patch.dict(os.environ, {"DATABASE_URL": database_url}):
            self.assertEqual(get_database_url(), database_url)

    def test_rejects_non_sqlite_database_urls(self) -> None:
        with patch.dict(
            os.environ,
            {"DATABASE_URL": "postgresql://localhost/mockmeup"},
        ):
            with self.assertRaisesRegex(RuntimeError, "must use SQLite"):
                get_database_url()
