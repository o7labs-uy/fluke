// Where the user is in the app, as Fluke reads it. Every message carries it
// (`sessionsApi.followUp`), so a turn never runs on the previous repo.
let current: string | undefined;

export const setUiContext = (context: string) => {
  current = context;
};

export const getUiContext = () => current;
