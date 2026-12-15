# Renderer conventions

For every new UI element, first check `components/ui` for a suitable shadcn/ui component. If the component is missing, check the official shadcn/ui registry and use the version that matches `components.json` when available. Compose existing components and variants before creating a custom control.

Use the shared `ViewportTooltip` from [viewport-controls/viewport-tooltip.tsx](viewport-controls/viewport-tooltip.tsx) for every new icon-only button. Give the button a localized accessible name and use the default top placement for the hint. Keep the existing tooltip component as the source of its styling and interaction.

Use the shared [Toast](components/ui/toast.tsx) for floating feedback. Connect `onClose` to dismiss the current message so every toast has a working close button.
