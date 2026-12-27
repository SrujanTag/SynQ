import { createContext, useContext, useEffect, useState } from "react";
import { authApi } from "../services/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => localStorage.getItem("synq_token"));
  const [loading, setLoading] = useState(Boolean(localStorage.getItem("synq_token")));

  useEffect(() => {
    function handleUnauthorized() {
      localStorage.removeItem("synq_token");
      setToken(null);
      setUser(null);
    }
    window.addEventListener("synq:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("synq:unauthorized", handleUnauthorized);
  }, []);

  useEffect(() => {
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    authApi
      .me()
      .then((data) => {
        if (!cancelled) setUser(data.user);
      })
      .catch(() => {
        if (!cancelled) {
          localStorage.removeItem("synq_token");
          setToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  async function login(email, password) {
    const data = await authApi.login({ email, password });
    localStorage.setItem("synq_token", data.token);
    localStorage.setItem("synq_username", data.user.username);
    setToken(data.token);
    setUser(data.user);
    return data.user;
  }

  async function register(username, email, password) {
    const data = await authApi.register({ username, email, password });
    localStorage.setItem("synq_token", data.token);
    localStorage.setItem("synq_username", data.user.username);
    setToken(data.token);
    setUser(data.user);
    return data.user;
  }

  function logout() {
    localStorage.removeItem("synq_token");
    setToken(null);
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
