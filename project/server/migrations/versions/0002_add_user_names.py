"""Add first and last names to user profiles."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0002_user_names"
down_revision = "0001_custom_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("first_name", sa.String(length=80), nullable=True))
    op.add_column("users", sa.Column("last_name", sa.String(length=80), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "last_name")
    op.drop_column("users", "first_name")
