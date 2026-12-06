import { audienceRoutes } from "@/lib/docs/routes";

const routes = audienceRoutes("product");

export const revalidate = 60;
export const generateMetadata = routes.homeMetadata;
export default routes.Home;
