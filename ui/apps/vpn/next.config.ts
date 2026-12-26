import type { NextConfig } from 'next';

// The VPN page (Plan 9g): its own export under /vpn/, the one prefix core's
// gate opens off the VPN (class enrol). Every file it loads is under /vpn/.
const nextConfig: NextConfig = {
  output: 'export',
  basePath: '/vpn',
  trailingSlash: true,
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
