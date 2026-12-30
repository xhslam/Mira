/** Android build codes stay monotonic; release numbers are user-facing. */
function formatAndroidVersion(build) {
  return Number.isSafeInteger(build) && build >= 100001 && build <= 999_999_999
    ? `1.0.${build - 100000}`
    : "1.0.0";
}

module.exports = { formatAndroidVersion };
