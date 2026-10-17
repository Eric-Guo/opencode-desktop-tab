import { expect, test } from "bun:test"
import { settingsLocale } from "../src/shared/copy"

test.each([
  { stored: '{"locale":"zh"}', languages: ["en-US"], expected: "zh" },
  { stored: '{"locale":"en"}', languages: ["zh-CN"], expected: "en" },
  { stored: '{"locale":"fr"}', languages: ["zh-CN"], expected: "en" },
  { stored: null, languages: ["fr-FR", "zh-CN", "en-US"], expected: "zh" },
  { stored: null, languages: ["en-GB", "zh-CN"], expected: "en" },
  { stored: "invalid", languages: ["zh-Hans"], expected: "zh" },
  { stored: '{"locale":false}', languages: ["zh-TW"], expected: "zh" },
  { stored: "null", languages: ["de-DE"], expected: "en" },
  { stored: "{}", languages: [], expected: "en" },
])("settings locale uses the host preference before system languages: $stored / $languages", (input) => {
  expect(settingsLocale(input.stored, input.languages)).toBe(input.expected)
})
