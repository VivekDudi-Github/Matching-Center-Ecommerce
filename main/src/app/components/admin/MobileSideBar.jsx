"use client";

import { useState } from "react";
import Link from "next/link";
import { redirect, usePathname } from "next/navigation";

import { AnimatePresence, motion } from "framer-motion";

import {
  Menu,
  X,
  LayoutDashboard,
  Package,
  ShoppingCart,
  Users,
  Images,
  Settings,
  Store,
  ChevronRightIcon,
  ChevronLeftIcon,
  Bell,
  LogOutIcon,
} from "lucide-react";
import { signOut } from "next-auth/react";

const links = [
  {
    label: "Dashboard",
    href: "/admin",
    icon: LayoutDashboard,
  },
  {
    label: "Products",
    href: "/admin/products",
    icon: Package,
  },
  {
    label: "Orders",
    href: "/admin/orders",
    icon: ShoppingCart,
  },
  {
    label: "Customers",
    href: "/admin/customers",
    icon: Users,
  },
  {
    label: "Settings",
    href: "/admin/settings",
    icon: Settings,
  },
];

export default function MobileSidebar() {
  const pathname = usePathname();

  const [open, setOpen] = useState(false);

  const handleSignOut = async () => {
    await signOut({callbackUrl: "/"});
    redirect("/");
  };
  return (
    <>
      {/* Top Bar */}

      <header className="  z-40  flex h-14 items-center justify-between border-b border-zinc-400 shadow shadow-black/50 bg-white pl-4 dark:border-zinc-800 dark:bg-zinc-900 lg:hidden duration-200">
        <button onClick={() => setOpen(true)}>
          <ChevronRightIcon size={26} />
        </button>

        <div className="ml-auto flex items-center gap-3">

          <button className="relative rounded-xl p-2 transition hover:bg-zinc-100 dark:hover:bg-zinc-800">
            <Bell size={20} />

            <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-red-500" />
          </button>

          <div className="flex items-center gap-3 rounded-xl border border-zinc-200 px-3 py-2 dark:border-zinc-700">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-900 text-sm font-bold text-white dark:bg-white dark:text-zinc-900">
              A
            </div>

            <div className=" lg:block">
              <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                Admin
              </p>

              <p className="text-xs text-zinc-500">
                Store Owner
              </p>
            </div>
          </div>
        </div>
      </header>

      <AnimatePresence>
        {open && (
          <>
            {/* Overlay */}

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-40 "
            />

            {/* Drawer */}

            <motion.aside
              initial={{ x: -300 }}
              animate={{ x: 0 }}
              exit={{ x: -300 }}
              transition={{ type: "spring", stiffness: 300, damping: 30 }}
              className="fixed left-0 top-13 z-50 flex h-screen  flex-col bg-white dark:bg-zinc-900"
            >
              {/* Header */}

              <div className="h-13 flex justify-between items-center border-b border-zinc-200 px-5 dark:border-zinc-800">

                <button onClick={() => setOpen(false)}>
                  <ChevronLeftIcon size={26} />
                </button>
              </div>

              {/* Links */}

              <nav className="flex-1 flex items-center flex-col gap-2 py-2">
                {links.map((item) => {
                  const active = pathname?.toLowerCase() === item.href.toLowerCase();
                  
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setOpen(false)}
                    >
                      <div
                        className={`flex items-center justify-start gap-4 duration-200 rounded-md
                          ${active ? 'bg-black dark:bg-white text-white dark:text-black' : 'hover:bg-zinc-400  text-black dark:text-white hover:text-white  dark:hover:bg-zinc-500 dark:hover:text-black'}`}
                      >
                        <div className="p-2  ">   
                          <item.icon size={25}/>
                        </div>

                        {/* {item.label} */}
                      </div>
                    </Link>
                  );
                })}
                <div
                  onClick={async() => handleSignOut()}
                  className={`flex items-center justify-start gap-4 duration-200 rounded-md p-2
                      text-red-500 hover:bg-red-500 hover:text-white `}
                 >
                    <LogOutIcon size={20} />
                </div>
              </nav>

              {/* Footer */}

              {/* <div className="border-t border-zinc-200 p-5 dark:border-zinc-800">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-900 text-white dark:bg-white dark:text-zinc-900">
                    A
                  </div>

                  <div>
                    <p className="font-medium text-zinc-900 dark:text-white">
                      Admin
                    </p>

                    <p className="text-xs text-zinc-500">
                      Store Owner
                    </p>
                  </div>
                </div>
              </div> */}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}