import { createTheme, type MantineColorsTuple } from '@mantine/core';

// Teal from the UI mockup (docs/ui/heron-returns-ui.html), #1f6f78 at index 6.
const heron: MantineColorsTuple = [
  '#e6f4f5',
  '#cfe3e5',
  '#a3cdd1',
  '#73b5bb',
  '#4da1a8',
  '#33949c',
  '#1f6f78',
  '#1a6068',
  '#145058',
  '#0c3f46',
];

export const theme = createTheme({
  primaryColor: 'heron',
  primaryShade: 6,
  colors: { heron },
  defaultRadius: 'md',
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
});
