import { Box, Button, Group, LoadingOverlay, TextInput, useMantineColorScheme } from "@mantine/core";
import { useForm } from "@mantine/form";
import { useContext, useRef, useState } from "react";
import { notifications } from "@mantine/notifications";
import { useLocation, useNavigate } from "react-router";
import { Constants } from "../model/Constants";
import { AuthContext } from "./AuthContext";
import { useTranslation } from "react-i18next";
import { apiJson, errorMessage, jsonBody, storeSession } from "../api/client";

interface LoginResponse {
  message: string;
  jwt_token?: string;
}

const LoginForm = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { colorScheme } = useMantineColorScheme();
  const isDarkMode = colorScheme === "dark";
  const [loading, setLoading] = useState(false);
  const { setAuthStatus, setUsername } = useContext(AuthContext);

  const { t } = useTranslation();

  const savedUsername = localStorage.getItem(Constants.username);

  const form = useForm({
    mode: "uncontrolled",
    initialValues: {
      username: savedUsername || "",
      password: "",
    },

    validate: {
      username: (value) => {
        return value.trim().length > 0 ? null : t("LoginUsernameRequired", { defaultValue: "Username is required" });
      },
      password: (value) => {
        return value.length > 0 ? null : t("LoginPasswordRequired", { defaultValue: "Password is required" });
      },
    },
  });

  const passwordRef = useRef<HTMLInputElement>(null);

  const handleUsernamelKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && passwordRef.current) {
      event.preventDefault();
      passwordRef.current.focus();
    }
  };

  const handleSubmit = async (values: typeof form.values) => {
    setLoading(true);
    const username = values.username.trim();

    try {
      const data = await apiJson<LoginResponse>(
        "/login",
        { method: "POST", ...jsonBody({ username, password: values.password }) },
        { skipUnauthorizedHandler: true }
      );

      storeSession(username, data.jwt_token);
      setUsername(username);
      setAuthStatus("LoggedIn");
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== "/login" ? from : "/", { replace: true });
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Error", { defaultValue: "Error" }),
        message: errorMessage(error, t("LoginFailed", { defaultValue: "Invalid username or password" })),
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box
      pos="relative"
      w={320}
      mx="auto"
      className={isDarkMode ? "!bg-gray-800 !text-gray-100" : "!bg-white !text-gray-900"}
      style={{
        borderRadius: "8px",
        padding: "16px",
        boxShadow: isDarkMode ? "0 2px 4px rgba(0, 0, 0, 0.5)" : "0 2px 4px rgba(0, 0, 0, 0.1)",
      }}
    >
      <form onSubmit={form.onSubmit(handleSubmit)}>
        <LoadingOverlay visible={loading} zIndex={1000} overlayProps={{ radius: "sm", blur: 2 }} />
        <TextInput
          withAsterisk
          label={t("LoginUsername", { defaultValue: "Username" })}
          key={form.key("username")}
          {...form.getInputProps("username")}
          mb={form.errors.username ? "xs" : "md"}
          onKeyDown={handleUsernamelKeyDown}
          styles={{
            input: {
              border: "1px solid",
              borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
              borderRadius: "0.5rem",
              backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
              color: isDarkMode ? "white" : "black",
            },
            label: {
              color: isDarkMode ? "white" : "black",
            },
          }}
        />

        <TextInput
          withAsterisk
          label={t("LoginPassword", { defaultValue: "Password" })}
          type="password"
          key={form.key("password")}
          {...form.getInputProps("password")}
          mb={form.errors.password ? "xs" : "md"}
          ref={passwordRef}
          styles={{
            input: {
              border: "1px solid",
              borderColor: isDarkMode ? "rgb(75, 85, 99)" : "rgb(229, 231, 235)",
              borderRadius: "0.5rem",
              backgroundColor: isDarkMode ? "rgb(55, 65, 81)" : "white",
              color: isDarkMode ? "white" : "black",
            },
            label: {
              color: isDarkMode ? "white" : "black",
            },
          }}
        />

        <Group justify="space-between" mt="md">
          <Button
            type="submit"
            disabled={loading}
            variant="light"
            color="blue"
            radius="md"
            className={`!transition-colors !font-medium ${isDarkMode
              ? "!bg-gray-700 !text-gray-200 hover:!bg-gray-600"
              : "!bg-blue-50 !text-blue-600 hover:!bg-blue-100"
              }`}
          >
            {t("LoginButton", { defaultValue: "Log in" })}
          </Button>
        </Group>
      </form>
    </Box>
  );
};

export default LoginForm;
