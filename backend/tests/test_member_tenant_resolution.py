from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.config import AppSettings, get_settings
from backend.app.core.auth import get_clerk_claims
from backend.app.db.base import Base
from backend.app.db import tenant_sessions
from backend.app.main import app
from backend.app.models import GymSettings
from backend.app.models.fitness_assessment import FitnessAssessment
from backend.app.models.gym_event import GymEvent
from backend.app.models.member import Member
from backend.app.models.workout import (
    WorkoutAssignment,
    WorkoutExercise,
    WorkoutProgram,
    WorkoutSession,
)
from backend.app.api.routes import member_portal
from backend.platform import app as platform_app


def _engine_factory():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    return engine, sessionmaker(bind=engine, expire_on_commit=False)


def _gym_settings(name: str) -> GymSettings:
    return GymSettings(
        id=1,
        gym_name=name,
        timezone="Africa/Nairobi",
        currency="KES",
        attendance_duplicate_interval_minutes=5,
        inactivity_threshold_days=14,
        renewal_reminder_days_before=3,
        peak_access_hours_configured=False,
        owner_bootstrap_completed=True,
    )


def _member(email: str, name: str) -> Member:
    return Member(
        id=uuid4(),
        member_number=f"MG-{uuid4().hex[:10].upper()}",
        full_name=name,
        phone=f"07{uuid4().int % 10**8:08d}",
        email=email,
        qr_token=uuid4().hex,
        status="active",
    )


@pytest.fixture
def demo_fit_journey(monkeypatch):
    registry_engine, registry_factory = _engine_factory()
    platform_app.PlatformBase.metadata.create_all(registry_engine)
    gym_data = {
        "mygym_fitness_dev": _engine_factory(),
        "mygym_demo": _engine_factory(),
        "mygym_tenant_new_club": _engine_factory(),
    }
    for _, (engine, _) in gym_data.items():
        Base.metadata.create_all(engine)

    gyms = [
        platform_app.GymTenant(
            id=str(uuid4()),
            slug="mygym-fitness-ke",
            name="MyGym Fitness KE",
            environment_kind="development",
            database_ref="mygym_fitness_dev",
            status="active",
        ),
        platform_app.GymTenant(
            id=str(uuid4()),
            slug="demofit-studio",
            name="DemoFit Studio",
            environment_kind="demo",
            database_ref="mygym_demo",
            status="active",
        ),
        platform_app.GymTenant(
            id=str(uuid4()),
            slug="new-club",
            name="New Club",
            environment_kind="customer",
            database_ref="mygym_tenant_new_club",
            status="active",
        ),
    ]
    with registry_factory() as registry:
        registry.add_all(gyms)
        registry.commit()

    factories = {name: factory for name, (_, factory) in gym_data.items()}
    monkeypatch.setattr(
        platform_app, "platform_session_factory", lambda: registry_factory
    )
    monkeypatch.setattr(
        tenant_sessions,
        "existing_factory",
        lambda database_name: factories[database_name],
    )
    monkeypatch.setattr(
        tenant_sessions,
        "tenant_factory",
        lambda database_name: factories[database_name],
    )
    verified_profile = lambda _user_id, _secret: ("Amina", {"amina@example.test"})
    monkeypatch.setattr(member_portal, "get_verified_clerk_profile", verified_profile)
    monkeypatch.setattr(
        "backend.app.core.auth.get_verified_clerk_profile", verified_profile
    )

    for gym in gyms:
        _, factory = gym_data[gym.database_ref]
        with factory() as session:
            session.add(_gym_settings(gym.name))
            if gym.name == "MyGym Fitness KE":
                session.add(_member("someone-else@example.test", "Different Member"))
            else:
                member = _member("amina@example.test", "Amina Member")
                session.add(member)
                if gym.name == "DemoFit Studio":
                    session.flush()
                    now = datetime.now(timezone.utc)
                    event = GymEvent(
                        id=uuid4(),
                        name="DemoFit Mobility",
                        description="Member mobility class",
                        starts_at=now + timedelta(days=2),
                        ends_at=now + timedelta(days=2, hours=1),
                        capacity=8,
                        confirmed_count=0,
                        status="published",
                    )
                    program = WorkoutProgram(
                        id=uuid4(),
                        name="DemoFit Strength Basics",
                        goal="Build strength",
                        goals_supported=["build_strength"],
                        minimum_experience="beginner",
                        maximum_experience="advanced",
                        recommended_days_per_week=3,
                        expected_session_minutes=45,
                        equipment_requirements=[],
                        trainer_review_required=False,
                        status="active",
                    )
                    session.add_all([event, program])
                    session.flush()
                    exercise = WorkoutExercise(
                        id=uuid4(),
                        program_id=program.id,
                        position=0,
                        name="Goblet squat",
                        sets=3,
                        repetitions=10,
                        rest_seconds=60,
                    )
                    assignment = WorkoutAssignment(
                        id=uuid4(),
                        program_id=program.id,
                        member_id=member.id,
                        starts_on=date.today(),
                        status="assigned",
                    )
                    assessment = FitnessAssessment(
                        id=uuid4(),
                        member_id=member.id,
                        recorded_at=now,
                        weight_kg=72,
                        height_cm=170,
                        bmi=24.9,
                    )
                    session.add_all([exercise, assignment, assessment])
            session.commit()

    def override_registry():
        with registry_factory() as registry:
            yield registry

    app.dependency_overrides.clear()
    app.dependency_overrides[get_clerk_claims] = lambda: {"sub": "user_amina"}
    app.dependency_overrides[get_settings] = lambda: AppSettings(
        clerk_secret_key="test-only"
    )
    app.dependency_overrides[platform_app.platform_db] = override_registry
    try:
        with TestClient(app) as client:
            yield client, gyms, factories, gym_data
    finally:
        app.dependency_overrides.clear()
        registry_engine.dispose()
        for engine, _ in gym_data.values():
            engine.dispose()


def test_member_discovery_and_complete_demofit_journey(demo_fit_journey):
    client, gyms, factories, _ = demo_fit_journey
    gym_ids = {gym.name: gym.id for gym in gyms}

    discovered = client.get("/api/member/gyms")
    assert discovered.status_code == 200, discovered.text
    assert [item["name"] for item in discovered.json()] == [
        "DemoFit Studio",
        "New Club",
    ]

    demo_gym = gym_ids["DemoFit Studio"]
    context = f"?gym={demo_gym}"
    profile = client.get(f"/api/member/me{context}")
    assert profile.status_code == 200, profile.text
    assert profile.json()["fullName"] == "Amina Member"
    assert profile.json()["memberNumber"]

    with factories["mygym_demo"]() as session:
        member = session.get(Member, UUID(profile.json()["id"]))
        assert member is not None
        assert member.clerk_user_id == "user_amina"

    workouts = client.get(f"/api/member/workouts{context}")
    assert workouts.status_code == 200, workouts.text
    assert workouts.json()[0]["programName"] == "DemoFit Strength Basics"
    assignment_id = workouts.json()[0]["id"]
    exercise_id = workouts.json()[0]["exercises"][0]["id"]

    saved = client.post(
        f"/api/member/workouts/{assignment_id}/sessions{context}",
        json={"exercises": [{"exerciseId": exercise_id, "completed": True}]},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["status"] == "completed"

    events = client.get(f"/api/member/events{context}")
    assert events.status_code == 200, events.text
    assert events.json()[0]["name"] == "DemoFit Mobility"
    event_id = events.json()[0]["id"]
    registration = client.post(
        f"/api/member/events/{event_id}/registration{context}"
    )
    assert registration.status_code == 201, registration.text
    assert registration.json()["status"] == "confirmed"

    progress = client.get(f"/api/member/progress{context}")
    assert progress.status_code == 200, progress.text
    assert len(progress.json()["assessments"]) == 1
    assert progress.json()["workoutsThisMonth"] == 1

    wrong_gym = client.get(
        f"/api/member/me?gym={gym_ids['MyGym Fitness KE']}"
    )
    assert wrong_gym.status_code == 403
    assert wrong_gym.json()["code"] == "member_account_unlinked"

    with factories["mygym_fitness_dev"]() as session:
        assert session.scalar(select(Member).where(Member.clerk_user_id == "user_amina")) is None
    with factories["mygym_demo"]() as session:
        assert session.scalar(
            select(WorkoutSession).where(
                WorkoutSession.member_id == UUID(profile.json()["id"])
            )
        ) is not None
