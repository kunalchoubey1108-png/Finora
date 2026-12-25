import { describe, expect, it } from "vitest";
import { scoreLead } from "../lib/agents";
import { syntheticLeads } from "../data/leads";

const base = syntheticLeads[0];

describe("scoreLead", () => {
  it("is deterministic: the same lead always gets the same score", () => {
    expect(scoreLead(base).score).toEqual(scoreLead(base).score);
  });

  it("does not mutate the lead it is given", () => {
    const snapshot = JSON.parse(JSON.stringify(base));
    scoreLead(base);
    expect(base).toEqual(snapshot);
  });

  it("keeps every score inside its documented bounds for all synthetic leads", () => {
    for (const lead of syntheticLeads) {
      const { score } = scoreLead(lead);
      expect(score.productFit).toBeLessThanOrEqual(100);
      expect(score.conversionProbability).toBeLessThanOrEqual(96);
      expect(score.onboardingConfidence).toBeLessThanOrEqual(98);
      expect(score.complianceRisk).toBeGreaterThanOrEqual(18);
      expect(score.complianceRisk).toBeLessThanOrEqual(98);
    }
  });

  it("derives the decision grade from the business-value thresholds", () => {
    for (const lead of syntheticLeads) {
      const { businessValue, decisionGrade } = scoreLead(lead).score;
      const expected =
        businessValue >= 170000 ? "A" : businessValue >= 140000 ? "B" : businessValue >= 100000 ? "C" : "D";
      expect(decisionGrade).toBe(expected);
    }
  });

  it("never lowers product fit when income rises", () => {
    const low = scoreLead({ ...base, income: 40000 }).score.productFit;
    const mid = scoreLead({ ...base, income: 120000 }).score.productFit;
    const high = scoreLead({ ...base, income: 300000 }).score.productFit;
    expect(mid).toBeGreaterThanOrEqual(low);
    expect(high).toBeGreaterThanOrEqual(mid);
  });

  it("floors compliance risk at 18 even for the lowest-risk profile", () => {
    const safest = { ...base, age: 18, digitalAffinity: 100, digitalComfort: 100 };
    expect(scoreLead(safest).score.complianceRisk).toBe(18);
  });

  it("scores lower digital comfort as higher compliance risk", () => {
    const comfortable = scoreLead({ ...base, digitalComfort: 95 }).score.complianceRisk;
    const uncomfortable = scoreLead({ ...base, digitalComfort: 20 }).score.complianceRisk;
    expect(uncomfortable).toBeGreaterThan(comfortable);
  });
});
