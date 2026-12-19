# WolfSense design system

WolfSense uses neutral colors and compact layouts so observations and actions are easy to scan. This guide covers the shared React components and the conventions they follow.

## Visual foundations

- Support dark, light, and system themes. Use neutral charcoal for dark surfaces.
- Use Inter for typography, Lucide for icons, and emerald green for the primary accent.
- Use subtle borders and consistent spacing. Keep gradients, glass effects, shadows, and other decoration restrained.
- Provide visible focus states and pair status colors with text or icons. Design navigation and data views for narrow and wide screens.

## Semantic colors

| Token | Light | Dark |
| --- | --- | --- |
| `background` | `#FAFAFA` | `#101010` |
| `sidebar` | `#F5F5F5` | `#111111` |
| `surface` | `#FFFFFF` | `#171717` |
| `elevated` | `#F0F0F0` | `#1C1C1C` |
| `border` | `#E5E5E5` | `#292929` |
| `foreground` | `#171717` | `#F5F5F5` |
| `secondary-foreground` | `#525252` | `#A3A3A3` |
| `muted-foreground` | `#646464` | `#929292` |
| `primary` | `#047857` | `#10B981` |
| `primary-foreground` | `#FFFFFF` | `#061F17` |
| `primary-hover` | `#056348` | `#22C992` |
| `primary-active` | `#054D39` | `#0EA574` |
| `accent` | `#6D28D9` | `#8B5CF6` |
| `information` | `#1D4ED8` | `#3B82F6` |
| `danger` | `#B91C1C` | `#EF4444` |
| `danger-foreground` | `#FFFFFF` | `#190606` |
| `danger-hover` | `#991B1B` | `#F87171` |
| `danger-active` | `#7F1D1D` | `#E24747` |
| `warning` | `#92400E` | `#F59E0B` |
| `control-border` | `#767676` | `#7F7F7F` |
| `control-hover` | `#EBEBEB` | `#242424` |
| `control-active` | `#E2E2E2` | `#303030` |
| `focus` | `#047857` | `#34D399` |
| `disabled` | `#F0F0F0` | `#252525` |
| `disabled-foreground` | `#646464` | `#A3A3A3` |
| `disabled-border` | `#B8B8B8` | `#484848` |
| `success-surface` | `#E4F5EC` | `#11281F` |
| `success-foreground` | `#065F46` | `#6EE7B7` |
| `error-surface` | `#FCE8E8` | `#321B1B` |
| `error-foreground` | `#991B1B` | `#FCA5A5` |
| `warning-surface` | `#FFF1D4` | `#30230E` |
| `warning-foreground` | `#78350F` | `#FCD34D` |
| `info-surface` | `#E8EFFF` | `#17263C` |
| `info-foreground` | `#1E40AF` | `#93C5FD` |

Use semantic Tailwind utilities such as `bg-background`, `bg-surface`, `bg-elevated`, `text-foreground`, and `text-muted-foreground`. Tailwind's `@theme inline` maps them to the CSS custom properties. Use `border-border` for decorative divisions and `border-control-border` for input boundaries. Status and toast messages pair readable text with the appropriate status surface and foreground. [Tailwind theme variables](https://tailwindcss.com/docs/theme)

## Type, spacing, and accessibility

Inter Variable is self-hosted through Fontsource. The fallback is the system sans-serif stack. Use 12–13px for supporting text, 14px for interface labels, 14–16px for body text, 18–20px for section headings, and 24–30px for page headings. Use Tailwind's `tabular-nums` for columns or readings that need aligned digits. [Inter Variable](https://fontsource.org/fonts/inter/about)

Use Tailwind's spacing scale. Buttons have 32px, 40px, or 44px minimum heights. Inputs are 40px high, with 16px text on narrow screens. Theme options have 44px targets and can wrap on narrow screens. Controls use 6px corners and cards use 8px corners. Use 16–20px padding for compact cards and 20–24px for standard cards.

Keyboard focus uses a visible 2px semantic outline. Native radio controls expose the current selection and arrow-key behavior. Native labels and required flags describe form controls. Support and error text are linked with `aria-describedby`, and errors mark the input invalid and announce through an alert. The spinner animates only when motion is permitted. Contrast verification targets 4.5:1 for normal text and 3:1 for applicable control boundaries and focus indications. [WCAG 2.2 contrast requirements](https://www.w3.org/TR/WCAG22/#contrast-minimum)

Earlier shared-control checks measured normal-text contrast of at least 5.19:1 in light and 4.88:1 in dark, and control boundaries or focus indicators of at least 3.51:1 in light and 3.30:1 in dark. The browser release check sampled semantic colors, keyboard focus and dialog dismissal, 44px targets on key workspace controls, reduced motion, and reflow from 320px through 1920px. The check sampled implemented screens and shared controls. Full assistive-technology verification remains outside this pass.

## Common components

| Component | API |
| --- | --- |
| `Button` | Native button props including `type`, defaulting to `button`. `variant` is `primary`, `secondary`, `outline`, `ghost`, or `danger`. `size` is `sm`, `default`, or `lg`. Use `icon`, `loading`, and optional `loadingText`. Provide a label for icon-only buttons. |
| `Input` | Native input props and React 19 `ref`. Use `invalid` or `aria-invalid` for an invalid appearance. Supports controlled values and `defaultValue`. |
| `PasswordInput` | Wraps `Input` and preserves its props and ref. The keyboard-accessible show or hide button keeps the value in the same control. Use `visibilityLabel` to distinguish a confirmation field. |
| `FormField` | One native form control or `Input` child with `label`, optional `id`, `required`, `description`, and a safe `error` string. Preserves the child's ID when supplied and merges existing description IDs. |
| `Loader` | `size` is `sm`, `default`, or `lg`. The default visible status is Loading. Use a specific label for a pending page or data section and `label={null}` inside an already labeled control. |
| `Card` | Children and standard div props for a padded surface. Set `compact` for denser sections. |
| `MetricCards` | A labeled definition list of readings and supporting text. Uses tabular figures and one column below 360px, two from 360px, and four from 1280px. |
| `StatusBadge` | Text children or an `aria-label` as a text fallback. `variant` is `success`, `danger`, `warning`, `info`, or `neutral`. |
| `ThemeSwitcher` | A native radio group for Light, Dark, and System inside `ThemeProvider`. |

`AuthLayout` centers forms and owns the shared header. `AuthFormShell` supplies the card, heading, and form-specific description. Forms reuse `FormField` for labels and error relationships. OTPs use one text field with a numeric keyboard hint and one-time-code autocomplete, so leading zeros and full-code paste work. Submit buttons display their current action while busy. Field and form errors stay with the form, and success notices use the root toaster.

## Theme and notifications

The head loads the same-origin `theme-init.js` before the React module. It sets the resolved `data-theme` and `color-scheme` on the root element. React continues with the same resolution rules. `useTheme()` provides `preference`, `resolvedTheme`, and `setPreference`. Only the selected theme is stored under `wolfsense-theme`. Missing or invalid storage falls back to System. If storage is blocked, changes work for the current page.

The one root Sonner toaster uses the resolved theme and appears at the bottom right. Call `toast.success(message)`, `toast.error(message)`, `toast.info(message)`, or `toast.warning(message)` when a feature needs feedback. Pass a short, safe user-facing message and leave API error normalization separate. Sonner provides a labeled dismiss button and a live announcement region. [Sonner Toaster](https://sonner.emilkowal.ski/toaster)

## Public landing page

Keep the public page focused on implemented HTTP(S) monitoring, manual and scheduled checks, charts, and history. Label illustrative metrics as samples. Guest actions link to signup and sign-in, while signed-in users continue to the workspace or email verification.

## Dashboard navigation

- **Workspace** — Overview, Monitors, Incidents, Settings
- **Future modules** — Alerts, Status Pages, Deployments, Infrastructure, Logs, Integrations, AI Assistant

Incident history uses aligned columns on wide screens and labeled, stacked rows on smaller screens. Pair each status with a text label. Use danger for open incidents, success for resolved incidents and neutral for cancellations. Show the closure reason separately and mark incidents from a previous target.

Keep primary destinations visible. Group future modules under one native Planned modules disclosure. Open it when a planned destination is active. Use the same WolfSense brand in all layouts and expose `aria-current="page"` for the selected destination. Unfinished destinations use the shared Coming Soon card. V1 analytics live in Overview and Monitor Details. The legacy Analytics URL redirects to Overview.

Overview shows the confirmed name, range controls, compact metrics, and an availability breakdown. Use shared column headings for the wide monitor table and inline field labels when monitor rows stack. Monitor Details shows Active or Paused beside its name and places latest observed availability and manual-result feedback before performance and history. Use the common status badge and semantic outcome colors. Keep permanent deletion in the saved configuration card, away from routine actions. Reuse the overview time-range control, chart colors, UTC labels, and keyboard-accessible data tables. Let long monitor names and target URLs wrap on narrow screens.

Check History uses a table at wide widths and labeled cards on smaller screens. Show seconds and UTC on each observation timestamp, use semantic outcome badges, and label earlier revisions Previous target. Use an em dash for unavailable HTTP status or latency and retain a displayed zero when it was measured. Keep filters and paging controls usable with a keyboard in both themes.

Settings uses separate Profile, Security, and Appearance cards. Show confirmed initials, the saved name, and the read-only verified email in Profile. Place the all-device sign-out explanation above the password form. Reuse password visibility controls and the shared theme switcher so the header and settings preferences stay synchronized.

Use semantic primary and accent tokens for chart strokes, border and secondary text tokens for axes, and a fixed 0–100% scale for uptime. Keep chart markers visible for isolated observations, preserve gaps for missing observations, and offer a keyboard-discoverable table for the plotted values. Show observed availability and paused configuration as distinct text labels.

At 1024px and above, use a 248px sidebar, a 64px collapsed rail with accessible link labels, and a 64px header. The sidebar scrolls independently. Give dashboard content 16px inline padding at phone widths and 24px from 640px. Below 1024px, use a labeled modal navigation drawer. The close button receives initial focus, background interactions are blocked, and dismissal restores focus to the opener. On smaller headers, the theme radios use icons and keep their accessible labels. The account disclosure shows the full name and email with wrapping.

Monitor rows stack into cards on narrower screens. Keep long names and saved target URLs wrappable. Show Active or Paused with the status badge, use a native select for intervals, and use the danger button for final deletion confirmation. The monitor dialogs use native modal focus containment and return focus when dismissed.
