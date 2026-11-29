// The shell and the standalone reader share this origin, including its IndexedDB.
export function createHost() {
  return {
    async call(name) {
      if (name !== "reader.signOut") throw new Error("Unknown Lampbean host operation");
      localStorage.removeItem("lampbean.last-owner");
      const reader = await import("/assets/offline.js");
      // Older readers keep the last owner only in localStorage.
      if (reader.signOut) await reader.signOut();
      return null;
    }
  };
}
