import assert from "node:assert/strict";
import test from "node:test";

import { buildPackSuggestion } from "../src/lib/pack-suggestions.ts";

test("la propuesta prioriza caducidad sin llenar el pack con un único alimento", () => {
  const proposal = buildPackSuggestion([
    { id: "m1", name: "Mejillones", category: "Proteínas", quantity: 20, expiresAt: "2027-01-05" },
    { id: "m2", name: "Mejillones", category: "Proteínas", quantity: 20, expiresAt: "2027-01-06" },
    { id: "a1", name: "Arroz", category: "Cereales", quantity: 4, expiresAt: "2027-02-01" },
    { id: "v1", name: "Judías verdes", category: "Verduras", quantity: 6, expiresAt: "2027-02-03" },
    { id: "g1", name: "Garbanzos", category: "Legumbres", quantity: 6, expiresAt: "2027-02-04" },
  ], { maxLines: 4, today: "2027-01-01" });

  assert.equal(proposal.lotCount, 4);
  assert.equal(proposal.foodCount, 4);
  assert.equal(proposal.categoryCount, 4);
  assert.deepEqual(Object.keys(proposal.selected), ["m1", "a1", "v1", "g1"]);
  assert.equal(proposal.selected.m1, 1);
});

test("la propuesta excluye lotes caducados y lotes ya asignados", () => {
  const proposal = buildPackSuggestion([
    { id: "old", name: "Antiguo", quantity: 1, expiresAt: "2026-12-31" },
    { id: "packed", name: "En caja", quantity: 1, expiresAt: "2027-01-02", assigned: true },
    { id: "free", name: "Libre", quantity: 0.5, expiresAt: "2027-01-03" },
  ], { today: "2027-01-01" });

  assert.deepEqual(proposal.selected, { free: 0.5 });
  assert.equal(proposal.excludedExpired, 1);
  assert.equal(proposal.excludedAssigned, 1);
});
