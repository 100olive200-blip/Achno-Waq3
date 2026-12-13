// Eight-pointed star (two overlapped squares), the geometry behind zellige tilework.
// Inner radius ratio 0.765 is where the two squares' edges intersect.
export function starPath(cx = 50, cy = 50, outer = 48, ratio = 0.765) {
  const inner = outer * ratio
  const points = []
  for (let i = 0; i < 16; i += 1) {
    const angle = (Math.PI / 8) * i - Math.PI / 2
    const radius = i % 2 === 0 ? outer : inner
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`)
  }
  return `M${points.join('L')}Z`
}

export const STAR_PATH = starPath()