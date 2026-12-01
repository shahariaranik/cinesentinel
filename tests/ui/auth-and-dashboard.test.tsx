import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthPage } from "../../src/pages/AuthPage";
import { AuthProvider } from "../../src/contexts/AuthContext";

describe("UI Components", () => {
  it("renders AuthPage with sign in form and CineSentinel branding", () => {
    render(
      <AuthProvider>
        <MemoryRouter>
          <AuthPage />
        </MemoryRouter>
      </AuthProvider>
    );

    expect(screen.getByText("CineSentinel")).toBeInTheDocument();
    expect(screen.getByText("Sign in to your monitor")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign In" })).toBeInTheDocument();
  });
});
