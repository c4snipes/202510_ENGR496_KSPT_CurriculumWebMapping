export const manifest = (() => {
function __memo(fn) {
	let value;
	return () => value ??= (value = fn());
}

return {
	appDir: "_app",
	appPath: "_app",
	assets: new Set(["PrimaryLogoUIndy_Stacked_Red.png","robots.txt"]),
	mimeTypes: {".png":"image/png",".txt":"text/plain"},
	_: {
		client: {start:"_app/immutable/entry/start.Bgrr1DpN.js",app:"_app/immutable/entry/app.DuiXsO4j.js",imports:["_app/immutable/entry/start.Bgrr1DpN.js","_app/immutable/chunks/WBmzK-Xj.js","_app/immutable/chunks/BT38JH3M.js","_app/immutable/chunks/BIWp3bJr.js","_app/immutable/entry/app.DuiXsO4j.js","_app/immutable/chunks/BT38JH3M.js","_app/immutable/chunks/-Pi3Yi02.js","_app/immutable/chunks/C9KC9nhL.js","_app/immutable/chunks/BIWp3bJr.js","_app/immutable/chunks/CzLrIUgk.js","_app/immutable/chunks/C1Gphi5C.js"],stylesheets:[],fonts:[],uses_env_dynamic_public:false},
		nodes: [
			__memo(() => import('./nodes/0.js')),
			__memo(() => import('./nodes/1.js')),
			__memo(() => import('./nodes/2.js'))
		],
		remotes: {
			
		},
		routes: [
			{
				id: "/",
				pattern: /^\/$/,
				params: [],
				page: { layouts: [0,], errors: [1,], leaf: 2 },
				endpoint: null
			}
		],
		prerendered_routes: new Set([]),
		matchers: async () => {
			
			return {  };
		},
		server_assets: {}
	}
}
})();
