export function homeForRole(role, standalone = false) {
  if (role === "ADMIN" && standalone) return "/login";
  return ({ OWNER: "/owner", CASHIER: "/cashier/pos", ADMIN: "/admin/shops" })[role] || "/login";
}

export function safeUser(user, session = user, standalone = false) {
  if (!user || !["OWNER", "CASHIER", "ADMIN"].includes(user.role)) return null;
  if (standalone && user.role === "ADMIN") return null;
  return {
    _id: user._id,
    username: user.username,
    email: user.email,
    avatar: user.avatar,
    role: user.role,
    ...(user.role !== "ADMIN"
      ? Object.fromEntries(
          ["shopName", "shopAddress", "shopContactNo"]
            .filter((field) => typeof session?.[field] === "string")
            .map((field) => [field, session[field]]),
        )
      : {}),
  };
}
