"""Add profile settings and persisted practice summaries."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0003_profile_progress"
down_revision = "0002_user_names"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("bio", sa.String(length=500), nullable=True))
    op.add_column(
        "users", sa.Column("target_role", sa.String(length=120), nullable=True)
    )
    op.add_column(
        "users",
        sa.Column("experience_level", sa.String(length=32), nullable=True),
    )
    op.add_column(
        "users", sa.Column("profile_photo_data", sa.LargeBinary(), nullable=True)
    )
    op.add_column(
        "users", sa.Column("profile_photo_type", sa.String(length=32), nullable=True)
    )
    op.add_column(
        "users",
        sa.Column(
            "progress_consent",
            sa.Boolean(),
            server_default=sa.text("0"),
            nullable=False,
        ),
    )
    op.add_column(
        "users",
        sa.Column("progress_consent_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "practice_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("client_session_id", sa.Uuid(), nullable=False),
        sa.Column("mode", sa.String(length=20), nullable=False),
        sa.Column("topic", sa.String(length=160), nullable=False),
        sa.Column(
            "completed_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("duration_seconds", sa.Integer(), nullable=False),
        sa.Column("score_percent", sa.Float(), nullable=True),
        sa.Column(
            "topic_scores",
            sa.JSON(),
            server_default=sa.text("'[]'"),
            nullable=False,
        ),
        sa.Column("feedback_summary", sa.JSON(), nullable=True),
        sa.Column("speaking_rate_wpm", sa.Float(), nullable=True),
        sa.Column("filler_rate_per_minute", sa.Float(), nullable=True),
        sa.Column("camera_facing_percent", sa.Float(), nullable=True),
        sa.Column("camera_sample_count", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "user_id",
            "client_session_id",
            name="uq_practice_sessions_client_session_id",
        ),
    )
    op.create_index(
        "ix_practice_sessions_completed_at",
        "practice_sessions",
        ["completed_at"],
    )
    op.create_index(
        "ix_practice_sessions_mode",
        "practice_sessions",
        ["mode"],
    )
    op.create_index(
        "ix_practice_sessions_user_id",
        "practice_sessions",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_practice_sessions_user_id", table_name="practice_sessions")
    op.drop_index("ix_practice_sessions_mode", table_name="practice_sessions")
    op.drop_index(
        "ix_practice_sessions_completed_at",
        table_name="practice_sessions",
    )
    op.drop_table("practice_sessions")
    op.drop_column("users", "progress_consent_at")
    op.drop_column("users", "progress_consent")
    op.drop_column("users", "profile_photo_type")
    op.drop_column("users", "profile_photo_data")
    op.drop_column("users", "experience_level")
    op.drop_column("users", "target_role")
    op.drop_column("users", "bio")
