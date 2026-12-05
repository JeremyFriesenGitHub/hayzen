# Using Hayzen

Hayzen is a free, local-first AI desktop companion for university students. All of your courses, grades, timetable, exam schedule, transcript, and chats stay on your own computer.

## 1. Connect Your University (One Sign-In)

1. Open **Settings → University** (or click the **University** status pill at the bottom of the sidebar) and choose your school.
2. Click **Sign in** to open your university's official login page (including Duo / MFA). Hayzen never sees or stores your university password.
3. Click **Sync all**. On single-SSO schools like **Carleton University**, that one login automatically syncs:
   - **Brightspace** — active courses, assignments, quizzes, live gradebook, announcements, and syllabus excerpts
   - **Carleton Central** — weekly class timetable (buildings, rooms, instructors, CRNs), official exam schedule (including seat rows), official final grades & CGPA, academic standing, and holds
   - **myAudit** — degree audit progress and remaining graduation requirements

Don't see your university yet? Anyone can add a school in under 40 lines — see [CONTRIBUTING-UNIVERSITIES.md](../../CONTRIBUTING-UNIVERSITIES.md) or file a [University integration request](../../.github/ISSUE_TEMPLATE/university_request.yml).

## 2. Choose Any AI Provider (Zero API Key Needed)

Open **Settings → AI providers** and pick whichever option you prefer—you can also switch models right inside the chat composer:
- **Local subscriptions (no API key):** Use your existing **Claude Code (`claude`)**, **Antigravity / Gemini (`agy`)**, or **Codex (`codex`)** CLI login on your laptop.
- **Sign in with ChatGPT:** Connect your ChatGPT plan via browser sign-in.
- **Ollama (100% offline & free):** Run local models on your own machine (`http://127.0.0.1:11434`).
- **API keys:** Bring your own Anthropic, Google Gemini, OpenAI, OpenRouter, or Groq key (stored encrypted in your OS keychain/DPAPI).

## 3. What You Can Ask Hayzen

- *"What's my exam schedule and where are my seat rows? Build a study plan around my classes."*
- *"What do I need on the COMP 3005 final to finish with an A?"*
- *"If I get two A's and two B+'s this term, what happens to my CGPA?"*
- *"Check my degree audit — what requirements and electives do I still need?"*
- *"Summarize the latest Brightspace announcements and propose any deadline updates to my Inbox."*

Every grade and CGPA number is calculated deterministically by code, every citation `[S:...]` links straight to the archived source, and every proposed edit lands in your **Inbox** for one-click Approve, Dismiss, or Undo.

## 4. Privacy, Export & Wipe

- Everything is stored locally on your computer (`hayzen-data/`).
- Demo mode runs in a separate `demo.db` file and never touches your real semester.
- Open **Settings → Your data** at any time to **Export JSON** or **Wipe all data**.
