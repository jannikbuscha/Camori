export interface ThemeColors {
  background: string;
  foreground: string;
  text: string;
  selectBg: string;
  selectFg: string;
  selectFg2: string;
  button: string;
  second: string;
  disabled: string;
  contrast: string;
  table: string;
  border: string;
  hl: string;
  tree: string;
  notif: string;
  accent: string;
  accent2: string;
  excluded: string;
  green: string;
  red: string;
  yellow: string;
  blue: string;
  purple: string;
  orange: string;
  cyan: string;
  white: string;
  gray: string;
  error: string;
  comments: string;
  vars: string;
  links: string;
  functions: string;
  keywords: string;
  tags: string;
  strings: string;
  operators: string;
  attributes: string;
  classes: string;
  numbers: string;
  parameters: string;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  className: string;
  desc: string;
  light: boolean;
  group: string;
  colors: ThemeColors;
}
