import type { GradeLetter, ProviderGPAScale, ProviderGradeScale } from "@orahako/academic-sdk"

export const DEMO_SCHOOL_ID = "demo"

const GRADE_LETTER_SET = new Set<GradeLetter>(["A+", "A", "A-", "B+", "B", "C+", "C", "D", "F"])

export const DEMO_GRADE_SCALE: ProviderGradeScale = {
  letterOfScore(score: number): GradeLetter {
    if (score >= 95) return "A+"
    if (score >= 90) return "A"
    if (score >= 85) return "A-"
    if (score >= 80) return "B+"
    if (score >= 75) return "B"
    if (score >= 70) return "C+"
    if (score >= 60) return "D"
    return "F"
  },
  letterOfGradeLevel(gradeLevel?: string): GradeLetter | undefined {
    if (!gradeLevel) return undefined
    const trimmed = gradeLevel.trim() as GradeLetter
    return GRADE_LETTER_SET.has(trimmed) ? trimmed : undefined
  },
}

export const DEMO_GPA_SCALE: ProviderGPAScale = {
  max: 4.0,
  bands: [
    { min: 0, letter: "F" },
    { min: 1.0, letter: "D" },
    { min: 2.0, letter: "C" },
    { min: 3.0, letter: "B" },
    { min: 3.7, letter: "A" },
  ],
}

export const DEMO_CAPTCHA_SVG_DATA_URL =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40"><rect width="120" height="40" rx="6" fill="#f4f4f5"/><text x="60" y="26" text-anchor="middle" font-family="monospace" font-size="18" font-weight="700" fill="#18181b" letter-spacing="4">DEMO</text></svg>`
  )
