// Demo seed: the Aug-5 launch scenario. Stable ids so re-seeding never duplicates
// and never wipes synced-in real Slack messages.

export const DEMO_SESSION_ID = "demo";

export const DEMO_MEMORY = [
  {
    id: "demo_slack_aug5",
    source: "slack" as const,
    title: "Launch moved to August 5",
    body: "Aria (PM) in #launch-coordination: 'Heads up — leadership pushed the launch from the 28th to August 5 to give us a clean week after security review. Locking that in the roadmap today.'",
    meta: { author: "Aria", channel: "#launch-coordination", date: "2026-07-15" },
  },
  {
    id: "demo_linear_owner",
    source: "linear" as const,
    title: "Launch owner: Sam",
    body: "ENG-442 'Public launch' — Assignee: Sam Patel. Due: 2026-08-05. Status: In Progress. Subtasks: cut release notes, sync with marketing, file change-request.",
    meta: { ticket: "ENG-442", owner: "Sam Patel", dueDate: "2026-08-05", url: "https://linear.app/sauna/issue/ENG-442" },
  },
  {
    id: "demo_cal_maya",
    source: "calendar" as const,
    title: "Maya is away (Jul 27 – Aug 9)",
    body: "Maya Chen — out of office Jul 27 through Aug 9. 'OOO — back Monday Aug 10. Reach out to Sam for launch-week questions.'",
    meta: { person: "Maya Chen", awayFrom: "2026-07-27", awayTo: "2026-08-09" },
  },
  {
    id: "demo_fact_secreview",
    source: "fact" as const,
    title: "Security review finishes Aug 3",
    body: "Per the security checklist posted in #security, the launch-blocking security review must finish before any customer-facing launch date is committed. Latest ETA: Monday, August 3.",
    meta: { date: "2026-08-03", source: "#security checklist" },
  },
  {
    id: "demo_fact_acme",
    source: "fact" as const,
    title: "Acme Corp is waiting on a launch date (Gmail thread)",
    body: "Customer thread with Priya Shah @ Acme Corp — she asked on Jul 14: 'Can you confirm a launch date this week? We need to brief our board by Friday.' Last internal note from sales: 'Do NOT commit a date until security review clears.'",
    meta: { customer: "Priya Shah", company: "Acme Corp", email: "priya.shah@acmecorp.com", threadId: "thread_acme_launch_2026", deadline: "Friday Jul 17" },
  },
];

export const DEMO_UTTERANCE = "Let's promise the customer we'll launch this Friday. Maya can own it.";
