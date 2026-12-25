const SplashScreen = () => {
    return (
        <div className="size-full flex flex-col items-center justify-between p-4">
            <div></div>

            <div className="flex flex-col items-center gap-4">
                <h1>LC AudioBook</h1>
                <p>The Audio Power House.</p>
            </div>

            <div className="w-full flex items-center justify-end">
                <small>Made with ❤️ by LumenCoreLabs</small>
            </div>
        </div>
    );
}

export default SplashScreen;
