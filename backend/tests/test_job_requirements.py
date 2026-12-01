import pytest

from app.job_matching import prepare_requirements, score_job
from app.job_requirements import extract_requirements


def target(field, value, priority, evidence):
    return {field: value, "priority": priority, "evidence": evidence}


def test_all_qualification_types_feed_exact_scorer():
    job = {
        "job_id": 1001,
        "description": (
            "Required: Python; SQL. Preferred: written communication. "
            "Bachelor’s degree required. Mid-level experience required."
        ),
    }
    result = extract_requirements(job)
    assert result["technical_skills"] == [
        target("name", name, "required", "Required: Python; SQL.")
        for name in ("python", "sql")
    ]
    assert result["soft_skills"] == [
        target("name", "written communication", "preferred", "Preferred: written communication.")
    ]
    assert result["education"] == target(
        "minimum", "bachelor", "required", "Bachelor’s degree required."
    )
    assert result["experience"] == target(
        "minimum", "mid", "required", "Mid-level experience required."
    )
    prepared = prepare_requirements(job, result, warnings=result["warnings"])
    profile = {
        "user_id": 1, "skills": ["Python", "SQL", "Written Communication"],
        "education_level": "bachelor", "experience_level": "mid",
    }
    assert score_job(profile, job, requirements=prepared)["match_score"] == 100


def test_required_preferred_and_unspecified_stay_local():
    result = extract_requirements({
        "description": "Python required. AWS preferred. Applicants should have Docker experience."
    })
    assert result["skills"] == [
        target("name", "python", "required", "Python required."),
        target("name", "aws", "preferred", "AWS preferred."),
        target("name", "docker", "unspecified", "Applicants should have Docker experience."),
    ]


def test_negation_and_ambiguous_abbreviation():
    result = extract_requirements({
        "description": "No degree required. Python is not required. R required. SQL preferred."
    })
    assert result["education_mentions"] == []
    assert result["education"] is None
    assert result["skills"] == [target("name", "sql", "preferred", "SQL preferred.")]
    assert result["warnings"] == ["qualification_abbreviation_ambiguous"]


@pytest.mark.parametrize("job", [{}, {"description": None}, {"description": " \n\t"}])
def test_missing_and_blank_descriptions(job):
    assert extract_requirements({**job, "title": "Python developer"}) == {
        "technical_skills": [], "soft_skills": [], "skills": [],
        "education": None, "experience": None, "education_mentions": [],
        "experience_mentions": [], "warnings": [],
    }


def test_shortened_description_stops_at_visible_qualifications():
    result = extract_requirements({
        "description": "Required: Python. Additional qualifications include a bachelor’s…"
    })
    assert result["skills"] == [target("name", "python", "required", "Required: Python.")]
    assert result["education"] is None
    assert result["experience"] is None
    assert result["warnings"] == ["description_partial"]


def test_alternatives_years_and_conflicting_levels_stay_unevaluable():
    result = extract_requirements({
        "description": (
            "Bachelor degree or equivalent experience required. "
            "5 years of experience required. Mid experience required. Senior experience preferred."
        )
    })
    assert result["education"] is None
    assert result["experience"] is None
    assert result["experience_mentions"] == [
        target("minimum", "mid", "required", "Mid experience required."),
        target("minimum", "senior", "preferred", "Senior experience preferred."),
    ]
    assert result["warnings"] == [
        "experience_ambiguous", "experience_level_unmapped", "qualification_alternative",
    ]


def test_multiline_heading_and_literal_skill_boundaries():
    result = extract_requirements({
        "description": "Required skills:\n- C++\n- React.js\nResponsibilities:\n- Java"
    })
    assert result["skills"] == [
        target("name", "c++", "required", "- C++"),
        target("name", "react.js", "required", "- React.js"),
    ]


@pytest.mark.parametrize("heading", ["", "Required skills:\n"])
def test_semicolon_separates_explicit_priorities(heading):
    result = extract_requirements({"description": heading + "Python required; AWS preferred."})
    assert result["skills"] == [
        target("name", "python", "required", "Python required"),
        target("name", "aws", "preferred", "AWS preferred."),
    ]


def test_unpunctuated_employer_heading_ends_qualification_section():
    result = extract_requirements({
        "description": "Required skills:\n- Python\nOur tech stack\n- Java"
    })
    assert result["skills"] == [target("name", "python", "required", "- Python")]


SRI_TECH_PREVIEW = (
    "Job ID: SRJ_7021 Location: Dallas, TX Employment Type: 1099, C2C, W-2 Company: "
    "SRI Tech Solutions Job Title: Frontend Developer ReactJS Location – Dallas, TX "
    "(Day 1 Onsite) J ob Description: Basic Qualifications Minimum 2 years of relevant "
    "professional experience using a modern UI programming language (JavaScript/TypeScript) "
    "Experience building modern UI products using React Proven ability to work across "
    "different teams and deliver complex products with multiple stakeholders BS. "
    "or higher in Co…"
)


def test_fallback_finds_skills_in_flattened_adzuna_preview():
    job = {"job_id": 7021, "description": SRI_TECH_PREVIEW}
    result = extract_requirements(job)
    evidence = SRI_TECH_PREVIEW[:SRI_TECH_PREVIEW.index("BS.") + 3]
    assert result["technical_skills"] == [
        target("name", name, "unspecified", evidence)
        for name in ("react", "javascript", "typescript")
    ]
    assert result["soft_skills"] == []
    assert result["education"] is None
    assert result["experience"] is None
    prepared = prepare_requirements(job, result, warnings=result["warnings"])
    profile = {
        "user_id": 1, "skills": ["React", "JavaScript", "TypeScript"],
        "education_level": "bachelor", "experience_level": "entry",
    }
    assert score_job(profile, job, requirements=prepared)["match_score"] > 0


def test_fallback_matches_whole_words_only():
    result = extract_requirements({
        "description": "We use JavaScript, GitHub and MySQL. Our team ships React.js apps."
    })
    assert [t["name"] for t in result["skills"]] == ["javascript", "react"]


def test_fallback_skips_negated_matches_and_maps_soft_skill_aliases():
    evidence = "Strong written communication, verbal communication, problem-solving and SQL."
    result = extract_requirements({
        "description": "No prior Python experience needed. " + evidence
    })
    assert result["technical_skills"] == [target("name", "sql", "unspecified", evidence)]
    assert result["soft_skills"] == [
        target("name", name, "unspecified", evidence)
        for name in ("communication", "problem solving")
    ]


def test_fallback_ignores_negation_far_from_the_skill():
    result = extract_requirements({
        "description": (
            "Build UIs with React and JavaScript, including but not limited to dashboards..."
        )
    })
    assert [t["name"] for t in result["skills"]] == ["react", "javascript"]


def test_fallback_maps_communication_skills_to_communication():
    result = extract_requirements({
        "description": "Strong communication skills and Python experience..."
    })
    assert [t["name"] for t in result["technical_skills"]] == ["python"]
    assert [t["name"] for t in result["soft_skills"]] == ["communication"]


def test_fallback_does_not_run_when_cue_rules_find_skills():
    result = extract_requirements({"description": "Python required. We also use Docker."})
    assert result["skills"] == [target("name", "python", "required", "Python required.")]
