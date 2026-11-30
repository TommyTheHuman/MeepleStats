import { useContext } from "react";
import { Navigate, useLocation } from "react-router";
import { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AuthContext } from "./AuthContext";

const ProtectedRoute = ({ children }: { children: ReactNode }) => {
  const { authStatus } = useContext(AuthContext);
  const location = useLocation();
  const { t } = useTranslation();

  if (authStatus === "Initial") {
    return <div>{t("Loading", { defaultValue: "Loading..." })}</div>; // Avoid flickering
  }

  if (authStatus === "Anonymous") {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return children;
};

export default ProtectedRoute;