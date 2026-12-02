"use client";

import { useState } from "react";
import { signOutAction } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";

const LOGIN_PATH = "/login";

/**
 * Ends the session and clears the role hint on the server, then does a
 * full-page navigation to `/login` (same reason as the login page: avoids the
 * client refresh failure under Cache Components).
 */
export const SignOutButton = () => {
  const [isPending, setIsPending] = useState(false);

  const handleClick = async () => {
    setIsPending(true);
    try {
      await signOutAction();
    } finally {
      // Hard navigation on purpose; see the component comment.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(LOGIN_PATH);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      onClick={handleClick}
      disabled={isPending}
      className="h-auto min-h-11 rounded-full px-5"
    >
      Sign out
    </Button>
  );
};
