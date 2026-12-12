import homeFaq from "@/content/pages/home-faq";
import { fill } from "@/content/template";
import { filledFaq } from "@/content/catalog";
import { FaqList } from "./parts";

/**
 * Home page FAQ from src/content/pages/home-faq.ts (numbers from data). Not
 * mounted yet: render it in src/pages/Index.tsx in place of the old FAQ and
 * set HOME_RENDERS_CONTENT_FAQ = true in src/content/catalog.ts in the same
 * change, so the FAQPage markup matches.
 */
const HomeFaq = () => <FaqList items={filledFaq(homeFaq.items, (s) => fill(s, { where: "home FAQ" }))} name="faq" />;

export default HomeFaq;
