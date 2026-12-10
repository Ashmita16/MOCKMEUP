"""Store explicit AI evaluation feedback reports."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0004_evaluation_feedback_reports"
down_revision = "0003_profile_progress"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "evaluation_feedback_reports",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("mode", sa.String(length=20), nullable=False),
        sa.Column("topic", sa.String(length=160), nullable=False),
        sa.Column("question", sa.String(length=1200), nullable=False),
        sa.Column("reason", sa.String(length=20), nullable=False),
        sa.Column("evaluation", sa.JSON(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_evaluation_feedback_reports_user_id",
        "evaluation_feedback_reports",
        ["user_id"],
    )
    op.create_index(
        "ix_evaluation_feedback_reports_mode",
        "evaluation_feedback_reports",
        ["mode"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_evaluation_feedback_reports_mode",
        table_name="evaluation_feedback_reports",
    )
    op.drop_index(
        "ix_evaluation_feedback_reports_user_id",
        table_name="evaluation_feedback_reports",
    )
    op.drop_table("evaluation_feedback_reports")
