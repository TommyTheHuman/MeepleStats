import { useContext } from "react";
import { Navigate } from "react-router";
import { ReactNode } from "react";
import { AuthContext } from "./AuthContext";

// Wraps pages that only make sense for anonymous users (login/register).
const PublicOnlyRoute = ({ children }: { children: ReactNode }) => {
  const { authStatus } = useContext(AuthContext);

  if (authStatus === "LoggedIn") {
    return <Navigate to="/" replace />;
  }

  return children;
};

export default PublicOnlyRoute;
