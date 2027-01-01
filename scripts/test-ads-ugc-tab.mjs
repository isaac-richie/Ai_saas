// Developer brief (7 Dec 2026), issue 4: declutter Quick video by moving "Make a set of ads (UGC)"
// and "Make a motion ad" into their own Ads & UGC tab.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const studio = readFileSync(new URL("../src/interface/components/fast-video/FastVideoStudio.tsx", import.meta.url), "utf8")
const createView = studio.slice(studio.indexOf('{activeTab === "builder" ? ('), studio.indexOf(') : activeTab === "ads" ? ('))
const adsView = studio.slice(studio.indexOf(') : activeTab === "ads" ? ('), studio.indexOf("<StoryboardPanel"))

test("the ad tools are in the Ads & UGC tab, not in Create", () => {
  assert.ok(createView.length > 1000 && adsView.length > 1000)
  for (const marker of ["Make an ad or a set", "<MotionAdCard />", "handleGenerateCampaign", "handleUseCampaignItem(item)"]) {
    assert.ok(!createView.includes(marker), `Create no longer has ${marker}`)
    assert.ok(adsView.includes(marker), `Ads & UGC has ${marker}`)
  }
  assert.match(adsView, /<section id="ads-ugc" aria-label="Ads and UGC"/)
  assert.ok(createView.includes("workspace-generate-bar"), "Create keeps its main button")
})

test("the tab bar always shows Create and Ads & UGC; Storyboard once there is one", () => {
  const bar = studio.slice(studio.indexOf('<div className="workspace-builder-tabs'), studio.indexOf('{activeTab === "builder" ? ('))
  assert.ok(!studio.includes('{activeTab === "storyboard" || storyboardItems.length > 0 ? (\n      <div className="workspace-builder-tabs'))
  assert.match(bar, /onClick=\{\(\) => setActiveTab\("ads"\)\}\s+aria-pressed=\{activeTab === "ads"\}[\s\S]*?Ads &amp; UGC/)
  assert.match(bar, /\{activeTab === "storyboard" \|\| storyboardItems\.length > 0 \? \(\s+<Button[\s\S]*?Storyboard \(/)
})

test("the tab is remembered, and using an ad opens it in Create", () => {
  assert.match(studio, /useState<"builder" \| "ads" \| "storyboard">\("builder"\)/)
  assert.match(studio, /parsed\.activeTab === "ads"/)
  const use = studio.slice(studio.indexOf("const handleUseCampaignItem"), studio.indexOf("const startCampaignItemGeneration"))
  assert.match(use, /setActiveTab\("builder"\)/)
  assert.match(use, /Ad prompt loaded into Create/)
})
