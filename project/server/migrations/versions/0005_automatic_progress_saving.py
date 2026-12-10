"""Enable automatic practice progress saving."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0005_automatic_progress_saving"
down_revision = "0004_evaluation_feedback_reports"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("UPDATE users SET progress_consent = 1")
    with op.batch_alter_table("users") as batch_op:
        batch_op.alter_column(
            "progress_consent",
            existing_type=sa.Boolean(),
            server_default=sa.text("1"),
            existing_nullable=False,
        )


def downgrade() -> None:
    op.execute("UPDATE users SET progress_consent = 0")
    with op.batch_alter_table("users") as batch_op:
        batch_op.alter_column(
            "progress_consent",
            existing_type=sa.Boolean(),
            server_default=sa.text("0"),
            existing_nullable=False,
        )
