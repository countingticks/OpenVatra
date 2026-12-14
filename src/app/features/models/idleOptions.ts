// Each option carries the minutes it stands for (null = never); the dropdown works with the string value.
export const idleOptions = [
  { value: '5', label: 'After 5 min', minutes: 5 },
  { value: '15', label: 'After 15 min', minutes: 15 },
  { value: '30', label: 'After 30 min', minutes: 30 },
  { value: '60', label: 'After 1 hour', minutes: 60 },
  { value: 'never', label: 'Never', minutes: null }
] as const
