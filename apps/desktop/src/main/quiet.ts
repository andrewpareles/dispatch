/** Tests run the app hidden (--hidden): it opens nothing outside itself, and deletes files where it would move them to the Trash. */
export const quiet = process.argv.includes("--hidden");
