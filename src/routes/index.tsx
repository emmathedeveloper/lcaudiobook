import MainScreen from "@src/screens/main";
import OutputScreen from "@screens/output";
import SplashScreen from "@screens/splash";
import UpdaterScreen from "@screens/updater";
import { createFileRoute } from "@tanstack/react-router";
import z from "zod";


export const Route = createFileRoute("/")({
	component: RouteComponent,
	validateSearch: z.object({
		view: z
			.enum([
				"splash",
				"main",
				"updater",
				"output",
			])
			.default("splash"),
		returnTo: z.string().optional(),
	}),
});

function RouteComponent() {
	const { view } = Route.useSearch();


	if (view == "splash") return <SplashScreen />;

	if (view == "updater") return <UpdaterScreen />;

	if (view == "output") return <OutputScreen />;

	return <MainScreen />
}