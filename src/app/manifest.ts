import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "the hanger",
    short_name: "the hanger",
    description: "Your wardrobe, beautifully digitised. Two closets, one home.",
    start_url: "/closets",
    display: "standalone",
    background_color: "#FFF8F2",
    theme_color: "#FFF8F2",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
