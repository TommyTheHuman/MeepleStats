import { useState } from "react";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { ModalsProvider } from "@mantine/modals";
import AuthProvider from "./components/AuthProvider";
import { router } from "./router";
import { theme } from "./theme";
import { RouterProvider } from "react-router";
import { ThemeContext } from "./ThemeContext";
import { Constants } from "./model/Constants";
import './i18n';

type ColorScheme = "light" | "dark";

const readStoredColorScheme = (): ColorScheme => {
  const stored = localStorage.getItem(Constants.colorScheme);
  return stored === "light" || stored === "dark" ? stored : "dark";
};

const App = () => {
  const [colorScheme, setColorScheme] = useState<ColorScheme>(readStoredColorScheme);

  const toggleColorScheme = (value?: ColorScheme) => {
    const next = value || (colorScheme === "dark" ? "light" : "dark");
    localStorage.setItem(Constants.colorScheme, next);
    setColorScheme(next);
  };

  return (
    <ThemeContext.Provider value={{ colorScheme, toggleColorScheme }}>
      <MantineProvider
        theme={{ ...theme }}
        forceColorScheme={colorScheme}
        defaultColorScheme="dark"
      >
        <Notifications />
        <ModalsProvider>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </ModalsProvider>
      </MantineProvider>
    </ThemeContext.Provider>
  );
};

export default App;