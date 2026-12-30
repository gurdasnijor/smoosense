'use client'

import HomeNavBar from '@/components/layout/HomeNavBar'
import BackToWork from '@/components/home/BackToWork'
import HomeInfoSection from '@/components/home/HomeInfoSection'
import ExampleVisualization from '@/components/home/ExampleVisualization'
import CatalogBrowser, { catalogQueryUrl, useCatalogMode } from '@/components/catalog/CatalogBrowser'

export default function Home() {
  const catalog = useCatalogMode()
  if (catalog) {
    return (
      <div className="h-screen flex flex-col bg-background">
        <HomeNavBar />
        <main className="container mx-auto flex flex-1 min-h-0 flex-col gap-3 px-4 py-8">
          <a className="self-end text-sm text-primary hover:underline" href={catalogQueryUrl()}>
            Write SQL
          </a>
          <div className="flex-1 min-h-0">
            <CatalogBrowser />
          </div>
        </main>
      </div>
    )
  }
  return (
    <div className="min-h-screen bg-background">
      <HomeNavBar />
      <main className="container mx-auto px-4 py-8">
        <div className="flex flex-col items-center justify-center min-h-[calc(100vh-200px)]">

          <BackToWork />

          <HomeInfoSection />

          <ExampleVisualization />
        </div>
      </main>
    </div>
  );
}
