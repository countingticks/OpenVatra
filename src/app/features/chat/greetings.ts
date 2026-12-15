export interface GreetingContext {
  now: Date
  /** When the newest chat last changed (ms); null = there are no chats; undefined = not known. */
  lastChatAt: number | null | undefined
  online: boolean
  /** The line shown last time. */
  previous: string | null
  /** 0 (included) to 1 (excluded), like Math.random. */
  random(): number
}

const minute = 60_000
const week = 7 * 24 * 60 * minute

const noChats = ['Welcome to the hearth', 'Pull up a chair']
const away = ['Good to see you again', "It's been a while", 'The embers kept']
const newYear = ['Happy New Year', 'New year, new fire']
const justNow = ['What next?', 'Another one?', 'Keep it going']
const offline = ['No internet, no problem', 'Just us and the fire']
const monday = ['New week, fresh fire', 'Monday. Where do we start?']
const friday = ['Almost the weekend', 'One last thing this week?']
const weekend = ['No rush today', 'Weekend project?', 'Take your time']

/** The row of the hour: 5:00 to 8:00, 8:00 to 12:00, 12:00 to 18:00, 18:00 to 23:00, else the night. */
function hourRow(hour: number): string[] {
  if (hour >= 5 && hour < 8) return ['Good morning', 'Early start', 'Up before the sun?']
  if (hour >= 8 && hour < 12) return ['Good morning', "What's on today?", 'Coffee first?']
  if (hour >= 12 && hour < 18) return ['Good afternoon', 'What are you working on?', 'Ready when you are']
  if (hour >= 18 && hour < 23) return ['Good evening', "What's on your mind?", 'Evening by the fire']
  return ['Still up?', 'The fire is still on', 'Quiet hours']
}

function pick<T>(items: T[], random: () => number): T {
  return items[Math.min(items.length - 1, Math.floor(random() * items.length))]
}

/** One line for a new chat: the first chat and a long absence win, then special days share the odds with the hour. */
export function pickGreeting(context: GreetingContext): string {
  const { now, lastChatAt, online, previous, random } = context
  const day = now.getDay()
  const hour = now.getHours()
  let row: string[]
  if (lastChatAt === null) row = noChats
  else if (lastChatAt !== undefined && now.getTime() - lastChatAt >= week) row = away
  else {
    const special: string[][] = []
    if ((now.getMonth() === 11 && now.getDate() === 31) || (now.getMonth() === 0 && now.getDate() === 1)) {
      special.push(newYear)
    }
    if (lastChatAt !== undefined && now.getTime() - lastChatAt < 10 * minute) special.push(justNow)
    if (!online) special.push(offline)
    if (day === 1 && hour >= 5 && hour < 12) special.push(monday)
    if (day === 5 && hour >= 12) special.push(friday)
    if ((day === 6 || day === 0) && hour >= 8 && hour < 23) special.push(weekend)
    row = special.length > 0 && random() < 0.5 ? pick(special, random) : hourRow(hour)
  }
  return pick(
    row.filter((line) => line !== previous),
    random
  )
}
