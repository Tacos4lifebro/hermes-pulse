#!/usr/bin/env python3
"""Fetch real public repository, release, and open-issue telemetry from NousResearch/hermes-agent.

Supports both GitHub REST API via stdlib urllib (for GitHub Actions with optional GITHUB_TOKEN)
and `--use-gh-cli` (for local authenticated runs via `/opt/homebrew/bin/gh api`).
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO = "NousResearch/hermes-agent"
GH_BIN = "/opt/homebrew/bin/gh"

BUCKETS: list[dict[str, Any]] = [
    {
        "id": "desktop_os",
        "label": "Desktop / macOS / Windows",
        "short_label": "Desktop & OS",
        "color": "#2563EB",
        "description": "Cross-platform desktop app, Windows, and macOS setup/runtime friction.",
        "count_query": f"repo:{REPO} is:issue is:open desktop OR windows OR macos",
        "issue_queries": [
            (f"repo:{REPO} is:issue is:open label:comp/desktop", "comments", "desc"),
        ],
        "pm_spec": {
            "owner": "Desktop & Core Agent",
            "problem": "Platform-specific crashes, path differences, and profile-serving bugs break day-1 desktop trust across macOS, Linux, and Windows.",
            "hypothesis": "Adding a 1-command pre-flight doctor check on first launch will cut platform-specific setup tickets and raise Day-1 activation.",
            "metric": "First-session `first_tool_success` rate segmented by OS (macOS / Linux / Windows).",
            "experiment": "Ship a pre-flight environment badge (`OK` / `Fix`) inside the desktop launcher and compare 14-day activation against control.",
            "guardrail": "Keep launch latency under 2 seconds and zero external network calls during offline checks.",
        },
    },
    {
        "id": "feature_demand",
        "label": "Open Feature Requests",
        "short_label": "Feature Demand",
        "color": "#059669",
        "description": "Highest-discussion community feature requests showing where users pull the roadmap.",
        "issue_queries": [
            (f"repo:{REPO} is:issue is:open label:type/feature", "comments", "desc"),
        ],
        "pm_spec": {
            "owner": "Product & Community",
            "problem": "High-comment feature requests signal unmet power-user demand scattered across 7,000+ open feature tickets.",
            "hypothesis": "Grouping top-commented requests into quarterly public milestone votes raises contributor retention and reduces duplicate issues.",
            "metric": "Duplicate feature-issue rate and % of shipped roadmap items linked to top-50 community threads.",
            "experiment": "Pin a monthly top-10 community priorities board linked directly to acceptance criteria and PR owners.",
            "guardrail": "Require clear scope acceptance criteria so community votes do not displace P0 reliability fixes.",
        },
    },
    {
        "id": "tools_skills",
        "label": "Tools & Skills Reliability",
        "short_label": "Tools & Skills",
        "color": "#3B82F6",
        "description": "Tool dispatch, MCP wiring, memory patching, and skill execution bugs.",
        "issue_queries": [
            (f"repo:{REPO} is:issue is:open label:comp/tools", "comments", "desc"),
        ],
        "pm_spec": {
            "owner": "Agent Runtime & Eval",
            "problem": "When advertised tools fail to dispatch or silently drop fields, users lose confidence in autonomous workflows immediately.",
            "hypothesis": "Enforcing automated tool-schema smoke tests and linter checks in CI lowers regression reports and improves task completion.",
            "metric": "Task completion rate on top-20 tool calls and mean time to detect advertised-but-nondispatchable regressions.",
            "experiment": "Block merges when any registered tool lacks a dry-run schema contract test covering valid and malformed args.",
            "guardrail": "Keep CI contract suite under 60 seconds using mocked local tool responses.",
        },
    },
    {
        "id": "install_update",
        "label": "Install & Update Friction",
        "short_label": "Install & Update",
        "color": "#10B981",
        "description": "First-run install failures, path conflicts, updates, and migration breakage.",
        "issue_queries": [
            (f"repo:{REPO} is:issue is:open label:area/install-update", "created", "desc"),
        ],
        "pm_spec": {
            "owner": "Growth & Onboarding",
            "problem": "Every failed install kills activation before a new user ever sees Hermes Agent complete one useful task.",
            "hypothesis": "Replacing manual troubleshooting with a guided 3-step copyable installer + auto-recovery hint lifts install-to-first-prompt conversion.",
            "metric": "`install` -> `first_prompt` -> `first_tool_success` funnel conversion across OSes.",
            "experiment": "A/B test starter template + interactive pre-check modal against current CLI/desktop install flow (check SRM first).",
            "guardrail": "Never block local demo/offline exploration behind mandatory API-key entry.",
        },
    },
    {
        "id": "enterprise_team",
        "label": "Enterprise / SSO / Slack / Teams",
        "short_label": "Enterprise",
        "color": "#1D4ED8",
        "description": "Workforce adoption, SSO, Slack/Teams surfaces, and customer-controlled deployment demand.",
        "issue_queries": [
            (f"repo:{REPO} is:issue is:open enterprise OR sso OR slack OR teams", "comments", "desc"),
        ],
        "pm_spec": {
            "owner": "Enterprise & Partnerships",
            "problem": "Teams moving from solo power users to company rollouts hit friction around Slack/Teams surfaces, SSO, and governance.",
            "hypothesis": "Publishing a clear Managed vs. Customer-Controlled checklist and 60-day pilot playbook speeds design-partner kickoff.",
            "metric": "Time from inbound enterprise inquiry to live-and-healthy pilot deployment and active agents per seat.",
            "experiment": "Score every inbound team with a 5-criterion rubric and send P0/P1 prospects a 1-page kickoff spec within 48 hours.",
            "guardrail": "Keep open-source self-hosting clearly separated from managed enterprise packaging.",
        },
    },
    {
        "id": "mobile",
        "label": "Mobile (iOS & Android)",
        "short_label": "Mobile",
        "color": "#047857",
        "description": "Pocket UX, voice notes, streaming parity, push notifications, and mobile onboarding.",
        "issue_queries": [
            (f"repo:{REPO} is:issue is:open mobile OR ios OR android", "comments", "desc"),
        ],
        "pm_spec": {
            "owner": "Mobile Product & Growth",
            "problem": "Mobile users expect voice-note parity, clear streaming feedback, and smooth reconnects from social click to installed app.",
            "hypothesis": "Tightening App Store/Play Store copy around 1-tap mobile workflows and shipping voice-reply parity lifts Day-7 mobile retention.",
            "metric": "Store-page install conversion rate and mobile Day-1 / Day-7 retention cohorts.",
            "experiment": "Run sequential store-listing screenshot test paired with a 24-hour helpful task-prompt push (strictly opt-in).",
            "guardrail": "Gate push frequency and measure opt-out rate alongside Day-7 retention.",
        },
    },
    {
        "id": "auth_billing",
        "label": "Auth & Billing",
        "short_label": "Auth & Billing",
        "color": "#2563EB",
        "description": "Authentication, API keys, credits, subscriptions, and payment edge cases.",
        "issue_queries": [
            (f"repo:{REPO} is:issue is:open label:area/auth", "comments", "desc"),
            (f"repo:{REPO} is:issue is:open label:area/billing", "comments", "desc"),
        ],
        "pm_spec": {
            "owner": "Paid Media & Monetization",
            "problem": "Confusing auth setup or billing failures kill paid-ad payback right at the moment a user tries to upgrade.",
            "hypothesis": "Reconciling paid clicks directly to verified upgrades/renewals (not console signups) and fixing auth drop-off improves true LTV:CAC.",
            "metric": "True CAC, refund rate, and 90-day collected cash per paid channel (`google_brand`, `google_nonbrand`, `meta`).",
            "experiment": "Split paid search into brand vs. non-brand, track click-to-renewal cash, and pause any channel >1.25x target CAC.",
            "guardrail": "Do not scale spend on small samples (<5 paying customers) or unattributed view-through claims.",
        },
    },
    {
        "id": "priority_p0_p1",
        "label": "Urgent P0 / P1 Issues",
        "short_label": "Urgent P0/P1",
        "color": "#E11D48",
        "description": "Maintainer-tagged critical and high-priority open defects across the codebase.",
        "issue_queries": [
            (f"repo:{REPO} is:issue is:open label:P0", "comments", "desc"),
            (f"repo:{REPO} is:issue is:open label:P1", "comments", "desc"),
        ],
        "pm_spec": {
            "owner": "Engineering & Support Triage",
            "problem": "P0/P1 issues directly govern release reliability and public sentiment across social and developer communities.",
            "hypothesis": "Linking P0/P1 burn-down status to every release note lowers support escalation volume and builds enterprise buyer trust.",
            "metric": "Open P0/P1 count, median time to triage, and repeat-bug reopen rate per release.",
            "experiment": "Publish a weekly top-5 blocker snapshot paired with exact owner, target release, and workaround links.",
            "guardrail": "Never close stale P0/P1 items automatically without reproduction confirmation.",
        },
    },
]


def _gh_api_get(endpoint: str) -> Any:
    proc = subprocess.run(
        [GH_BIN, "api", endpoint],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"gh api failed ({proc.returncode}) for {endpoint}: {proc.stderr.strip()}")
    return json.loads(proc.stdout)


def _urllib_get(endpoint: str, token: str | None) -> Any:
    url = f"https://api.github.com/{endpoint.lstrip('/')}"
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "hermes-pulse-fetcher/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def api_get(endpoint: str, use_gh_cli: bool, token: str | None) -> Any:
    if use_gh_cli:
        return _gh_api_get(endpoint)
    return _urllib_get(endpoint, token)


def _clean_issue(item: dict[str, Any]) -> dict[str, Any]:
    reactions = item.get("reactions") or {}
    return {
        "number": int(item["number"]),
        "title": str(item.get("title") or "").strip(),
        "html_url": str(item.get("html_url") or ""),
        "comments": int(item.get("comments") or 0),
        "reactions": int(reactions.get("total_count") or 0) if isinstance(reactions, dict) else 0,
        "labels": [str(lb.get("name")) for lb in (item.get("labels") or []) if isinstance(lb, dict) and lb.get("name")][:4],
        "created_at": str(item.get("created_at") or ""),
    }


def fetch_snapshot(use_gh_cli: bool, token: str | None) -> dict[str, Any]:
    repo_raw = api_get(f"repos/{REPO}", use_gh_cli, token)
    releases_raw = api_get(f"repos/{REPO}/releases?per_page=5", use_gh_cli, token)
    releases = [
        {
            "tag_name": str(r.get("tag_name") or ""),
            "name": str(r.get("name") or r.get("tag_name") or ""),
            "published_at": str(r.get("published_at") or ""),
            "html_url": str(r.get("html_url") or ""),
        }
        for r in (releases_raw if isinstance(releases_raw, list) else [])
    ]

    buckets_out: list[dict[str, Any]] = []
    for cfg in BUCKETS:
        total_count = 0
        seen_numbers: set[int] = set()
        merged_issues: list[dict[str, Any]] = []

        if "count_query" in cfg:
            time.sleep(1.2)
            encoded_cnt = urllib.parse.quote(cfg["count_query"], safe="")
            res_cnt = api_get(f"search/issues?q={encoded_cnt}&per_page=1", use_gh_cli, token)
            total_count = int(res_cnt.get("total_count") or 0)

        for q, sort, order in cfg["issue_queries"]:
            time.sleep(1.2)
            encoded_q = urllib.parse.quote(q, safe="")
            res = api_get(
                f"search/issues?q={encoded_q}&sort={sort}&order={order}&per_page=6",
                use_gh_cli,
                token,
            )
            if "count_query" not in cfg:
                total_count += int(res.get("total_count") or 0)
            for item in (res.get("items") or []):
                cleaned = _clean_issue(item)
                if cleaned["number"] not in seen_numbers:
                    seen_numbers.add(cleaned["number"])
                    merged_issues.append(cleaned)

        merged_issues.sort(key=lambda x: (-x["comments"], -x["reactions"], x["created_at"]))
        top_issues = merged_issues[:6]
        buckets_out.append(
            {
                "id": cfg["id"],
                "label": cfg["label"],
                "short_label": cfg["short_label"],
                "color": cfg["color"],
                "description": cfg["description"],
                "open_count": total_count,
                "issues": top_issues,
                "pm_spec": cfg["pm_spec"],
            }
        )
        print(f"[pulse] {cfg['id']}: {total_count} open issues ({len(top_issues)} sampled)", flush=True)

    return {
        "repo": {
            "full_name": str(repo_raw.get("full_name") or REPO),
            "description": str(repo_raw.get("description") or ""),
            "homepage": str(repo_raw.get("homepage") or "https://hermesagent.com"),
            "stargazers_count": int(repo_raw.get("stargazers_count") or 0),
            "forks_count": int(repo_raw.get("forks_count") or 0),
            "open_issues_count": int(repo_raw.get("open_issues_count") or 0),
            "pushed_at": str(repo_raw.get("pushed_at") or ""),
            "html_url": f"https://github.com/{REPO}",
        },
        "releases": releases,
        "buckets": buckets_out,
        "source_note": "Live counts queried directly from the public GitHub Search API for NousResearch/hermes-agent.",
        "fetched_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Fetch live NousResearch/hermes-agent telemetry snapshot.")
    ap.add_argument("--out", required=True, type=Path, help="Output JSON path")
    ap.add_argument("--use-gh-cli", action="store_true", help="Use local authenticated gh CLI")
    args = ap.parse_args(argv)

    token = os.environ.get("GITHUB_TOKEN") or None
    snapshot = fetch_snapshot(use_gh_cli=args.use_gh_cli, token=token)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote live snapshot to {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
