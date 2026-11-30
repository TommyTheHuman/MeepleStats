import { useNavigate } from "react-router";
import { useForm } from "@mantine/form";
import { useContext, useState } from "react";
import { Box, Button, Group, LoadingOverlay, Text, TextInput, useMantineColorScheme } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { AuthContext } from "./AuthContext";
import { useTranslation } from "react-i18next";
import { apiJson, errorMessage, jsonBody, storeSession } from "../api/client";

const MIN_PASSWORD_LENGTH = 6;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface RegisterResponse {
  message: string;
  jwt_token?: string;
}

const RegisterForm = () => {
  const navigate = useNavigate();
  const { colorScheme } = useMantineColorScheme();
  const isDarkMode = colorScheme === "dark";

  const [loading, setLoading] = useState(false);
  const { setAuthStatus, setUsername, config } = useContext(AuthContext);
  const { t } = useTranslation();

  const form = useForm({
    mode: "uncontrolled",
    initialValues: {
      username: "",
      mail: "",
      password: "",
      confirmPassword: "",
    },

    validate: {
      username: (value) => {
        return value.trim().length > 0 ? null : t("RegisterUsernameRequired", { defaultValue: "Username is required" });
      },
      mail: (value) => {
        return EMAIL_REGEX.test(value.trim()) ? null : t("RegisterMailInvalid", { defaultValue: "Enter a valid email address" });
      },
      password: (value) => {
        return value.length >= MIN_PASSWORD_LENGTH
          ? null
          : t("RegisterPasswordTooShort", { defaultValue: "Password must be at least {{count}} characters", count: MIN_PASSWORD_LENGTH });
      },
      confirmPassword: (value, values): string | null => {
        // Check if the password is the same as the confirmPassword
        return value === values.password ? null : t("RegisterPasswordsMismatch", { defaultValue: "Passwords do not match" });
      }
    },
  });

  const handleSubmit = async (values: typeof form.values) => {
    setLoading(true);
    const username = values.username.trim();

    try {
      const data = await apiJson<RegisterResponse>(
        "/register",
        { method: "POST", ...jsonBody({ username, mail: values.mail.trim(), password: values.password }) },
        { skipUnauthorizedHandler: true }
      );

      storeSession(username, data.jwt_token);
      setUsername(username);
      setAuthStatus("LoggedIn");
      navigate("/", { replace: true });
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Error", { defaultValue: "Error" }),
        message: errorMessage(error, t("RegisterFailed", { defaultValue: "Registration failed" })),
      });
    } finally {
      setLoading(false);
    }
  };

  if (!config.registrationEnabled) {
    return (
      <Box>
        <Text className={isDarkMode ? "!text-gray-300" : "!text-gray-600"}>
          {t("RegistrationDisabled", { defaultValue: "Registration is disabled on this server. Ask the administrator for an account." })}
        </Text>
      </Box>
    );
  }

  return (
    <Box>
      <LoadingOverlay visible={loading} />
      <form onSubmit={form.onSubmit(handleSubmit)}>
        <TextInput
          withAsterisk
          label={t("RegisterUsername", { defaultValue: "Username" })}
          key={form.key("username")}
          {...form.getInputProps("username")}
          mb={form.errors.username ? "xs" : "md"}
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
          label={t("RegisterMail", { defaultValue: "Mail" })}
          key={form.key("mail")}
          {...form.getInputProps("mail")}
          mb={form.errors.mail ? "xs" : "md"}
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
          label={t("RegisterPassword", { defaultValue: "Password" })}
          type="password"
          key={form.key("password")}
          {...form.getInputProps("password")}
          mb={form.errors.password ? "xs" : "md"}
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
          label={t("RegisterConfirmPassword", { defaultValue: "Confirm Password" })}
          type="password"
          key={form.key("confirmPassword")}
          {...form.getInputProps("confirmPassword")}
          mb={form.errors.confirmPassword ? "xs" : "md"}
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
            {t("RegisterButton", { defaultValue: "Register" })}
          </Button>
        </Group>
      </form>
    </Box>
  );

}

export default RegisterForm;