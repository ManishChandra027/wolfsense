# Proposed design system

WolfSense should feel like a modern, premium developer platform. Keep the interface minimal, neutral, and focused on monitoring data. Draw inspiration from the clarity of developer tools while keeping WolfSense's layout and components original.

## Visual foundations

- Support dark, light, and system themes. Use neutral charcoal for dark surfaces.
- Use Inter for typography, Lucide for icons, and emerald green for the primary accent.
- Use subtle borders and consistent spacing. Keep gradients, glass effects, shadows, and other decoration restrained.
- Provide visible focus states and pair status colors with text or icons. Design navigation and data views for narrow and wide screens.

## Proposed dark theme tokens

| Token | Value |
| --- | --- |
| Background | `#101010` |
| Sidebar | `#111111` |
| Surface | `#171717` |
| Elevated surface | `#1C1C1C` |
| Border | `#292929` |
| Primary text | `#F5F5F5` |
| Secondary text | `#A3A3A3` |
| Muted text | `#737373` |
| Primary | `#10B981` |
| Secondary accent | `#8B5CF6` |
| Information | `#3B82F6` |
| Danger | `#EF4444` |
| Warning | `#F59E0B` |

Finalize the tokens during the UI foundation work and verify contrast for actual foreground and background combinations across themes and interactive states.

## Planned dashboard navigation

- **V1** — Overview, Monitors, Analytics, Settings
- **Future modules** — Incidents, Alerts, Status Pages, Deployments, Infrastructure, Logs, Integrations, AI Assistant

When future user-facing modules appear in navigation, use centralized navigation configuration and one reusable Coming Soon page for unfinished modules. Add dashboard pages for user-facing functionality only.
