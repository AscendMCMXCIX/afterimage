import { AdminNav } from "@/components/admin/admin-nav";

/*
  Section navigation only. This layout renders no data and checks nothing: every admin page calls
  requirePageOwner() itself (a layout's check would not protect pages rendered alongside it).
*/
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <AdminNav />
      {children}
    </div>
  );
}
