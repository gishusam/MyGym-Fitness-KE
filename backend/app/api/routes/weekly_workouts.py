"""Weekly plans: separate additive APIs, never bypass tenant/member authorization."""
from __future__ import annotations

from datetime import date
from uuid import UUID, uuid4
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.core.auth import require_owner_or_trainer, get_current_member, get_member_db
from backend.app.db.session import get_db
from backend.app.models.member import Member
from backend.app.models.staff_user import StaffUser
from backend.app.models.workout import (
    WorkoutProgram, WorkoutAssignment, WeeklyWorkoutDay,
    WeeklyWorkoutExercise, WeeklyWorkoutLog,
)

router = APIRouter(tags=["weekly workouts"])

class ExerciseInput(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    sets: int = Field(ge=1, le=50)
    reps_min: int | None = Field(default=None, ge=1, le=1000)
    reps_max: int | None = Field(default=None, ge=1, le=1000)
    duration_seconds: int | None = Field(default=None, ge=1, le=86400)
    rest_seconds: int = Field(default=60, ge=0, le=3600)

    @model_validator(mode="after")
    def validate_target(self):
        if self.reps_min is None and self.duration_seconds is None:
            raise ValueError("Reps or duration required")
        if (self.reps_min is None) != (self.reps_max is None):
            raise ValueError("Both minimum and maximum reps are required")
        if self.reps_min is not None and self.reps_max < self.reps_min:
            raise ValueError("Maximum reps must not be less than minimum")
        return self

class DayInput(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    focus: str | None = Field(default=None, max_length=200)
    exercises: list[ExerciseInput] = Field(min_length=1, max_length=30)

class WeeklyProgramInput(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    goal: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    days: list[DayInput] = Field(min_length=2, max_length=7)

class LoggedExercise(BaseModel):
    exercise_id: UUID
    sets_completed: int = Field(ge=0, le=50)
    reps_completed: int | None = Field(default=None, ge=0, le=1000)
    weight_kg: float | None = Field(default=None, ge=0, le=1000)
    duration_seconds: int | None = Field(default=None, ge=0, le=86400)

class LogInput(BaseModel):
    session_date: date
    completed: bool = False
    entries: list[LoggedExercise] = Field(default_factory=list, max_length=30)


def _program_details(db: Session, program: WorkoutProgram):
    days = db.scalars(select(WeeklyWorkoutDay).where(WeeklyWorkoutDay.program_id == program.id).order_by(WeeklyWorkoutDay.position)).all()
    return {
        "id": str(program.id), "name": program.name, "goal": program.goal,
        "description": program.description, "daysPerWeek": len(days),
        "days": [{
            "id": str(day.id), "position": day.position, "name": day.name, "focus": day.focus,
            "exercises": [{
                "id": str(ex.id), "name": ex.name, "position": ex.position,
                "sets": ex.sets, "repsMin": ex.reps_min, "repsMax": ex.reps_max,
                "durationSeconds": ex.duration_seconds, "restSeconds": ex.rest_seconds,
            } for ex in db.scalars(select(WeeklyWorkoutExercise).where(WeeklyWorkoutExercise.day_id == day.id).order_by(WeeklyWorkoutExercise.position))],
        } for day in days],
    }

@router.post("/weekly-workouts", status_code=201)
def create_weekly_program(
    body: WeeklyProgramInput,
    staff: StaffUser = Depends(require_owner_or_trainer),
    db: Session = Depends(get_db),
):
    program = WorkoutProgram(
        id=uuid4(), name=body.name, goal=body.goal, description=body.description,
        recommended_days_per_week=len(body.days), expected_session_minutes=60,
        goals_supported=["general_wellness"], equipment_requirements=[],
        minimum_experience="beginner", maximum_experience="advanced",
        trainer_review_required=False, status="active", created_by_staff_id=staff.id,
    )
    db.add(program)
    db.flush()
    for day_index, day_input in enumerate(body.days):
        day = WeeklyWorkoutDay(id=uuid4(), program_id=program.id, position=day_index, name=day_input.name, focus=day_input.focus)
        db.add(day)
        db.flush()
        for ex_index, ex_input in enumerate(day_input.exercises):
            db.add(WeeklyWorkoutExercise(id=uuid4(), day_id=day.id, position=ex_index, **ex_input.model_dump()))
    db.commit()
    return _program_details(db, program)

@router.get("/weekly-workouts")
def list_weekly_programs(
    _staff: StaffUser = Depends(require_owner_or_trainer),
    db: Session = Depends(get_db),
):
    ids = select(WeeklyWorkoutDay.program_id).distinct()
    programs = db.scalars(select(WorkoutProgram).where(WorkoutProgram.id.in_(ids)).order_by(WorkoutProgram.name)).all()
    return [_program_details(db, program) for program in programs]

@router.get("/member/weekly-workouts")
def member_weekly_programs(
    member: Member = Depends(get_current_member),
    db: Session = Depends(get_member_db),
):
    assignments = db.scalars(select(WorkoutAssignment).where(
        WorkoutAssignment.member_id == member.id,
        WorkoutAssignment.status.in_(["assigned", "in_progress"]),
    ).order_by(WorkoutAssignment.starts_on.desc())).all()
    result = []
    for assignment in assignments:
        program = db.get(WorkoutProgram, assignment.program_id)
        if not program or db.scalar(select(WeeklyWorkoutDay.id).where(WeeklyWorkoutDay.program_id == program.id).limit(1)) is None:
            continue
        item = _program_details(db, program)
        item["assignmentId"] = str(assignment.id)
        item["startsOn"] = assignment.starts_on.isoformat()
        logs = db.scalars(select(WeeklyWorkoutLog).where(WeeklyWorkoutLog.assignment_id == assignment.id)).all()
        item["sessions"] = [{
            "dayId": str(log.day_id), "date": log.session_date.isoformat(),
            "completed": log.completed, "entries": log.entries,
        } for log in logs]
        result.append(item)
    return result

@router.post("/member/weekly-workouts/{assignment_id}/days/{day_id}/sessions")
def log_weekly_day(
    assignment_id: UUID, day_id: UUID, body: LogInput,
    member: Member = Depends(get_current_member),
    db: Session = Depends(get_member_db),
):
    assignment = db.scalar(select(WorkoutAssignment).where(
        WorkoutAssignment.id == assignment_id,
        WorkoutAssignment.member_id == member.id,
        WorkoutAssignment.status.in_(["assigned", "in_progress"]),
    ).with_for_update())
    if assignment is None:
        raise HTTPException(404, "Active member assignment not found")
    day = db.scalar(select(WeeklyWorkoutDay).where(
        WeeklyWorkoutDay.id == day_id,
        WeeklyWorkoutDay.program_id == assignment.program_id,
    ))
    if day is None:
        raise HTTPException(404, "Workout day does not belong to this assignment")
    if body.session_date < assignment.starts_on:
        raise HTTPException(422, "Cannot log before assigned start date")
    allowed = set(db.scalars(select(WeeklyWorkoutExercise.id).where(WeeklyWorkoutExercise.day_id == day_id)))
    ids = [entry.exercise_id for entry in body.entries]
    if len(set(ids)) != len(ids) or not set(ids).issubset(allowed):
        raise HTTPException(422, "Duplicate or foreign exercise IDs")
    entry = db.scalar(select(WeeklyWorkoutLog).where(
        WeeklyWorkoutLog.assignment_id == assignment_id,
        WeeklyWorkoutLog.day_id == day_id,
        WeeklyWorkoutLog.session_date == body.session_date,
    ).with_for_update())
    if entry is None:
        entry = WeeklyWorkoutLog(id=uuid4(), assignment_id=assignment_id, day_id=day_id, session_date=body.session_date)
        db.add(entry)
    entry.completed = body.completed
    entry.entries = [row.model_dump(mode="json") for row in body.entries]
    assignment.status = "in_progress"  # Do not complete entire recurring plan
    db.commit()
    return {"saved": True, "dayId": str(day_id), "sessionDate": body.session_date.isoformat(), "completed": entry.completed}
