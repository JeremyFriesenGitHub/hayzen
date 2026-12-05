# Hayzen

## Register

product

## Status and basis

Updated October 4, 2026. The user has also requested uOttawa compatibility: university-specific grading, official guidance and connections, with existing courses preserved. Current requirements come from `source/academic-intelligence-specification.md`, which supersedes the earlier brief in `source/original-vision.md`. Gmail forwarding is the primary email bridge; official BYO subscription paths and shared web/MCP context replace a DeepSeek-centred product. The user requests a sketchbook, scrapbook, thrifty indie aesthetic. Prioritization and implementation choices below are proposals, not validated research findings.

## Users

Carleton University and University of Ottawa students managing courses, deadlines, grades, email, and university procedures across disconnected systems. Start with one student's real semester, then a small pilot spanning several programs. The first surface is a responsive web app; a dedicated mobile app follows later.

Students may open Hayzen between classes with two minutes to spare, or sit down for a longer study session. They should immediately know what matters and be able to investigate the supporting detail.

## Product Purpose

**Your university life, understood.**

Hayzen connects student-specific information so a change in one place updates the rest of the semester. Its primary job is to reduce checking, copying, searching, interpreting, and remembering.

The defining loop is observe, understand, reconcile, update, explain, recommend, then act with student approval where appropriate.

## Brand Personality

Resourceful, personal, observant. A well-loved notebook that happens to understand the semester. The user-directed aesthetic is thrifty indie scrapbook: tactile, collected, informal, and intentionally made.

Copy is direct and reassuring without promising certainty. Say “Your professor moved the deadline to Friday” when supported. Say “These sources disagree” when unresolved. Avoid fake familiarity, productivity guilt, and academic disaster language.

## Anti-references

The supplied brief rejects university portals, enterprise dashboards, generic AI SaaS interfaces, spreadsheet-like home screens, and collections of unrelated widgets. Avoid turning the scrapbook direction into an unreadable pile of stickers, crooked controls, or handwriting everywhere.

## Design Principles

0. **Everything on the screen has an actual reason for being there.** This rule comes first and the others serve it. See "Every element earns its place" in `DESIGN.md` for the tests every word, number, button and card has to pass.
1. Answer what matters now before showing the entire semester.
2. Connect information: a professor update should affect every relevant view.
3. Show the source and the change history where trust matters.
4. Automate organization while preserving correction, override, and approval.
5. Use personality to make the product inviting and hierarchy to make it useful.

## Accessibility & Inclusion

Proposed implementation baseline: WCAG 2.2 AA, keyboard access, visible focus, reduced motion, readable type, and redundant labels for course colors and urgency. Verify these in implementation and student testing. Essential information must survive texture removal, zoom, and a screen reader. Support a lower-decoration appearance preference.

## First meaningful success

A student imports a timetable and syllabus, corrects the interpretation, sees the next class and deadline, imports a professor clarification, then sees the change reflected consistently in Home, Calendar, and the assessment detail with its source.

## Non-negotiable behavior

- Grades, recurrence, and time overlap use deterministic code.
- Every consequential academic claim links to evidence or clearly indicates missing evidence.
- Current official, historical official, and community information stay distinguishable.
- Ambiguity is visible; a later timestamp alone does not establish authority.
- Email sending and consequential university actions require student approval.
- Connection state, last successful update, correction, and disconnect are visible.
- Real integrations are never represented by a simulated connection success.

## Long-term scope

Preserve the original vision: Carleton knowledge, semester import, Home, calendar lenses and timeline, Courses and Files, Inbox, Grades, Exam Hub, Tasks, Ask Hayzen, intelligent changes, and approved actions. Later expansion includes advanced planning, historical course intelligence, campus navigation and 3D campus, mobile, course exploration, and additional universities.
