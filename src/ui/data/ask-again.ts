/**
 * Runs `ask` so that its last answer comes from a run that started after the last call. A call while a run is out does
 * not start a second one, which the client would join to the first and answer with what was true before the call: it
 * asks once more when the run is back. Each answer goes to `take`; a failed run is passed over.
 */
export function askAgainWhileOut<Answer>(ask: () => Promise<Answer>, take: (answer: Answer) => void): () => void {
  let out = false;
  let again = false;
  const run = () => {
    if (out) {
      again = true;
      return;
    }
    out = true;
    void ask()
      .then(take, () => undefined)
      .finally(() => {
        out = false;
        if (!again) return;
        again = false;
        run();
      });
  };
  return run;
}
