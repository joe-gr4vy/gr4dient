// utils.js
/**
 * Converts a company name into a valid Slack channel name (lowercase, hyphenated)
 */
function standardizeChannelName(companyName) {
  if (!companyName || typeof companyName !== 'string') {
    return 'opportunity-unknown-company';
  }

  // First, standardize the company name part
  const standardizedPart = companyName
    .toLowerCase()
    .normalize('NFD')                  // handle accents (é → e)
    .replace(/[\u0300-\u036f]/g, '')   // remove diacritics
    .replace(/[^a-z0-9\s-]/g, '')      // remove all special chars except space/hyphen
    .trim()
    .replace(/\s+/g, '-')              // spaces → hyphen
    .replace(/-+/g, '-')               // collapse multiple hyphens
    .replace(/^-+|-+$/g, '');          // trim start/end hyphens

  // Prepend the required prefix for production channels
  return `opportunity-${standardizedPart}`;
}

/**
 * Simple delay helper
 */
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = {
  standardizeChannelName,
  delay
};