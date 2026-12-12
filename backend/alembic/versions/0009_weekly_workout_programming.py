"""Add weekly workout days, exercises and repeatable session logs.

Revision ID: 0009_weekly_workout_programming
Revises: 0008_member_mobile_integration
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

revision = "0009_weekly_workout_programming"
down_revision = "0008_member_mobile_integration"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "weekly_workout_days",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("program_id", UUID(as_uuid=True), sa.ForeignKey("workout_programs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("focus", sa.String(200)),
        sa.UniqueConstraint("program_id", "position", name="uq_weekly_day_position"),
        sa.CheckConstraint("position BETWEEN 0 AND 6", name="ck_weekly_day_position"),
    )
    op.create_table(
        "weekly_workout_exercises",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("day_id", UUID(as_uuid=True), sa.ForeignKey("weekly_workout_days.id", ondelete="CASCADE"), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("sets", sa.Integer(), nullable=False),
        sa.Column("reps_min", sa.Integer()),
        sa.Column("reps_max", sa.Integer()),
        sa.Column("duration_seconds", sa.Integer()),
        sa.Column("rest_seconds", sa.Integer(), nullable=False, server_default="60"),
        sa.UniqueConstraint("day_id", "position", name="uq_weekly_exercise_position"),
        sa.CheckConstraint("sets BETWEEN 1 AND 50", name="ck_weekly_exercise_sets"),
        sa.CheckConstraint("reps_min IS NULL OR reps_min >= 1", name="ck_weekly_exercise_reps_min"),
        sa.CheckConstraint("reps_max IS NULL OR reps_max >= reps_min", name="ck_weekly_exercise_reps_max"),
    )
    op.create_table(
        "weekly_workout_logs",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("assignment_id", UUID(as_uuid=True), sa.ForeignKey("workout_assignments.id", ondelete="CASCADE"), nullable=False),
        sa.Column("day_id", UUID(as_uuid=True), sa.ForeignKey("weekly_workout_days.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("session_date", sa.Date(), nullable=False),
        sa.Column("completed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("entries", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("assignment_id", "day_id", "session_date", name="uq_weekly_log_assignment_day_date"),
    )


def downgrade():
    op.drop_table("weekly_workout_logs")
    op.drop_table("weekly_workout_exercises")
    op.drop_table("weekly_workout_days")
