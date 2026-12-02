import { redirect } from "next/navigation";

// This URL used to render a static, hardcoded catalogue (see
// src/views/EssentialOilsPage.jsx). The catalogue now comes from MongoDB
// through the Organic Essential Oil category page, so send visitors there.
export default function Page() {
  redirect("/organic-essential-oil.html");
}
