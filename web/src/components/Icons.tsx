/** Minimalist 1.5px-stroke geometric SVG icons matching the Swiss grid aesthetic. */

interface IconProps {
  size?: number;
}

const base = (size = 15) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.75",
  "stroke-linecap": "square" as const,
  "stroke-linejoin": "miter" as const,
});

export function IconPanelLeft(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <rect x="3" y="4" width="18" height="16" />
      <line x1="9" y1="4" x2="9" y2="20" />
    </svg>
  );
}

export function IconPanelRight(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <rect x="3" y="4" width="18" height="16" />
      <line x1="15" y1="4" x2="15" y2="20" />
    </svg>
  );
}

export function IconChat(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M4 5h16v11H9l-5 4V5z" />
    </svg>
  );
}

export function IconFiles(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M3 6h6l2 2h10v11H3V6z" />
    </svg>
  );
}

export function IconPlugins(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <rect x="3" y="3" width="7" height="7" />
      <rect x="14" y="3" width="7" height="7" />
      <rect x="3" y="14" width="7" height="7" />
      <path d="M17.5 14v7M14 17.5h7" />
    </svg>
  );
}

export function IconTerminal(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <polyline points="5 8 10 12 5 16" />
      <line x1="12" y1="16" x2="19" y2="16" />
    </svg>
  );
}

export function IconSearch(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <circle cx="11" cy="11" r="6.5" />
      <line x1="16" y1="16" x2="20.5" y2="20.5" />
    </svg>
  );
}

export function IconSun(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <circle cx="12" cy="12" r="4" />
      <line x1="12" y1="2.5" x2="12" y2="5" />
      <line x1="12" y1="19" x2="12" y2="21.5" />
      <line x1="2.5" y1="12" x2="5" y2="12" />
      <line x1="19" y1="12" x2="21.5" y2="12" />
      <line x1="5.3" y1="5.3" x2="7.1" y2="7.1" />
      <line x1="16.9" y1="16.9" x2="18.7" y2="18.7" />
      <line x1="18.7" y1="5.3" x2="16.9" y2="7.1" />
      <line x1="7.1" y1="16.9" x2="5.3" y2="18.7" />
    </svg>
  );
}

export function IconMoon(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
    </svg>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function IconMinus(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function IconFilePlus(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M5 3h9l5 5v13H5V3z" />
      <polyline points="14 3 14 8 19 8" />
      <line x1="12" y1="12" x2="12" y2="17" />
      <line x1="9.5" y1="14.5" x2="14.5" y2="14.5" />
    </svg>
  );
}

export function IconFolderPlus(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M3 6h6l2 2h10v11H3V6z" />
      <line x1="12" y1="11" x2="12" y2="16" />
      <line x1="9.5" y1="13.5" x2="14.5" y2="13.5" />
    </svg>
  );
}

export function IconEye(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

export function IconEyeOff(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M3 3l18 18" />
      <path d="M10.5 6.2A10.6 10.6 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.4 3.9" />
      <path d="M6.4 8.4A17 17 0 0 0 2 12s4 6 10 6c1.4 0 2.7-.3 3.9-.8" />
    </svg>
  );
}

export function IconEdit(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M15 4l5 5-11 11H4v-5L15 4z" />
    </svg>
  );
}

export function IconTrash(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <polyline points="4 6 20 6" />
      <path d="M9 6V4h6v2" />
      <path d="M6 6l1 14h10l1-14" />
    </svg>
  );
}

export function IconRefresh(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M20 12a8 8 0 1 1-2.3-5.7" />
      <polyline points="20 4 20 9 15 9" />
    </svg>
  );
}

export function IconSend(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <line x1="12" y1="19" x2="12" y2="5" />
      <polyline points="6 11 12 5 18 11" />
    </svg>
  );
}

export function IconStop(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <rect x="6" y="6" width="12" height="12" fill="currentColor" />
    </svg>
  );
}

export function IconSave(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M4 4h13l3 3v13H4V4z" />
      <rect x="8" y="4" width="7" height="5" />
      <rect x="7" y="13" width="10" height="7" />
    </svg>
  );
}

export function IconCode(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <polyline points="8 7 3 12 8 17" />
      <polyline points="16 7 21 12 16 17" />
    </svg>
  );
}

export function IconResetView(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <polyline points="4 9 4 4 9 4" />
      <polyline points="20 9 20 4 15 4" />
      <polyline points="4 15 4 20 9 20" />
      <polyline points="20 15 20 20 15 20" />
    </svg>
  );
}

export function IconList(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <line x1="4" y1="7" x2="20" y2="7" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="17" x2="14" y2="17" />
    </svg>
  );
}

export function IconPopout(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <path d="M14 4h6v6" />
      <line x1="10" y1="14" x2="20" y2="4" />
      <path d="M18 13v7H4V6h7" />
    </svg>
  );
}

export function IconPlay(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

export function IconLayers(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <polygon points="12 3 21 8 12 13 3 8 12 3" />
      <polyline points="3 12.5 12 17.5 21 12.5" />
      <polyline points="3 17 12 22 21 17" />
    </svg>
  );
}

export function IconSliders(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="18" x2="20" y2="18" />
      <rect x="7" y="4" width="3" height="4" fill="currentColor" />
      <rect x="14" y="10" width="3" height="4" fill="currentColor" />
      <rect x="9" y="16" width="3" height="4" fill="currentColor" />
    </svg>
  );
}

export function IconBox(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5 12 3" />
      <polyline points="4 7.5 12 12 20 7.5" />
      <line x1="12" y1="12" x2="12" y2="21" />
    </svg>
  );
}

export function IconGrid(props: IconProps) {
  return (
    <svg {...base(props.size)}>
      <rect x="3" y="3" width="8" height="8" />
      <rect x="13" y="3" width="8" height="8" />
      <rect x="3" y="13" width="8" height="8" />
      <rect x="13" y="13" width="8" height="8" />
    </svg>
  );
}

export function PluginRailIcon(props: { name?: string; size?: number }) {
  const size = props.size ?? 15;
  switch ((props.name || "plugins").toLowerCase()) {
    case "terminal":
      return <IconTerminal size={size} />;
    case "play":
      return <IconPlay size={size} />;
    case "layers":
      return <IconLayers size={size} />;
    case "sliders":
      return <IconSliders size={size} />;
    case "box":
      return <IconBox size={size} />;
    case "grid":
      return <IconGrid size={size} />;
    case "code":
      return <IconCode size={size} />;
    default:
      return <IconPlugins size={size} />;
  }
}
