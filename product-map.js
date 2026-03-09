/**
 * Product Map — Maps English item names to Danish search queries.
 *
 * Each entry has:
 *   da:    Primary Danish search term (used for eTilbudsavis)
 *   unit:  Expected unit / size for display
 */
const PRODUCT_MAP = {
  eggs:       { da: "æg",            unit: "10-12 stk" },
  milk:       { da: "mælk",          unit: "1 L" },
  cheese:     { da: "ost",           unit: "" },
  yogurt:     { da: "yoghurt",       unit: "" },
  oats:       { da: "havregryn",     unit: "" },
  rice:       { da: "ris",           unit: "" },
  pasta:      { da: "pasta",         unit: "" },
  bread:      { da: "brød",          unit: "" },
  butter:     { da: "smør",          unit: "" },
  chicken:    { da: "kylling",       unit: "" },
  tomatoes:   { da: "tomater",       unit: "" },
  potatoes:   { da: "kartofler",     unit: "" },
  onions:     { da: "løg",           unit: "" },
  fruit:      { da: "frugt",         unit: "" },
  vegetables: { da: "grøntsager",    unit: "" },
};

/**
 * Get the Danish search query for a given item.
 *
 * For items in the static map (legacy English names), returns the Danish translation.
 * For API-discovered items (already Danish, e.g. "Arla Minimælk 1L"),
 * strips size/quantity suffixes for better cross-store search results.
 */
function getSearchQuery(item) {
  if (PRODUCT_MAP[item]?.da) return PRODUCT_MAP[item].da;

  // Strip sizes from Danish product names (e.g. "Arla Minimælk 1L" → "Arla Minimælk")
  return item
    .replace(/\d+[.,]?\d*\s*(l|ml|cl|dl|g|kg|stk|pk)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim() || item;
}

module.exports = { PRODUCT_MAP, getSearchQuery };
